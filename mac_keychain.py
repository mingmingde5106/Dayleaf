"""Local API keys in the user's macOS login keychain. No subprocess or shell."""
from contextlib import ExitStack
import ctypes as c
from functools import cache
import hashlib
import re
import secrets


@cache
def _frameworks():
    cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    security = c.CDLL("/System/Library/Frameworks/Security.framework/Security")
    ptr, size = c.c_void_p, c.c_long

    def bind(fn, result, *args):
        fn.argtypes = args
        fn.restype = result

    bind(cf.CFStringCreateWithCString, ptr, ptr, c.c_char_p, c.c_uint32)
    bind(cf.CFDataCreate, ptr, ptr, c.c_char_p, size)
    bind(cf.CFDataGetLength, size, ptr)
    bind(cf.CFDataGetBytePtr, ptr, ptr)
    bind(cf.CFDictionaryCreateMutable, ptr, ptr, size, ptr, ptr)
    bind(cf.CFDictionarySetValue, None, ptr, ptr, ptr)
    bind(cf.CFRelease, None, ptr)
    bind(security.SecItemAdd, c.c_int32, ptr, c.POINTER(ptr))
    bind(security.SecItemCopyMatching, c.c_int32, ptr, c.POINTER(ptr))
    bind(security.SecItemDelete, c.c_int32, ptr)
    return cf, security


def _item(operation, endpoint, ref, value=None):
    if not re.fullmatch(r"keychain:[0-9a-f]{32}", ref):
        raise ValueError("密钥引用无效，请重新填写。")
    try:
        cf, security = _frameworks()
    except (OSError, AttributeError):
        raise ValueError("无法打开 macOS 钥匙串。") from None

    with ExitStack() as owned:
        def keep(obj):
            if not obj:
                raise ValueError("无法访问 macOS 钥匙串。")
            owned.callback(cf.CFRelease, obj)
            return obj

        def text(raw):
            return keep(cf.CFStringCreateWithCString(None, raw, 0x08000100))  # UTF-8

        def constant(name):
            return c.c_void_p.in_dll(security, name).value

        # Core Foundation exports callbacks as structs and string constants as pointers.
        key_callbacks = c.c_byte.in_dll(cf, "kCFTypeDictionaryKeyCallBacks")
        value_callbacks = c.c_byte.in_dll(cf, "kCFTypeDictionaryValueCallBacks")
        query = keep(cf.CFDictionaryCreateMutable(None, 0, c.byref(key_callbacks), c.byref(value_callbacks)))

        def put(name, obj):
            cf.CFDictionarySetValue(query, constant(name), obj)

        # A copied reference must not authorize sending a key to a different endpoint.
        account = hashlib.sha256((ref + "\n" + endpoint).encode("utf-8")).hexdigest()
        put("kSecClass", constant("kSecClassGenericPassword"))
        put("kSecAttrService", text(b"Dayleaf API"))
        put("kSecAttrAccount", text(account.encode("ascii")))
        if operation == "add":
            put("kSecValueData", keep(cf.CFDataCreate(None, value, len(value))))
            status = security.SecItemAdd(query, None)
        elif operation == "remove":
            status = security.SecItemDelete(query)
            if status == -25300:  # errSecItemNotFound
                return
        elif operation == "read":
            put("kSecReturnData", c.c_void_p.in_dll(cf, "kCFBooleanTrue").value)
            result = c.c_void_p()
            status = security.SecItemCopyMatching(query, c.byref(result))
            if status == 0:
                data = keep(result.value)
                return c.string_at(cf.CFDataGetBytePtr(data), cf.CFDataGetLength(data))
        else:
            raise ValueError("无效的钥匙串操作。")
        if status:
            raise ValueError("macOS 钥匙串访问失败。请解锁钥匙串并允许拾页访问。")


def add(endpoint: str, value: bytes) -> str:
    ref = "keychain:" + secrets.token_hex(16)
    _item("add", endpoint, ref, value)
    return ref


def read(endpoint: str, ref: str) -> bytes:
    return _item("read", endpoint, ref)


def remove(endpoint: str, ref: str):
    _item("remove", endpoint, ref)
