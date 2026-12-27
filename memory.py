"""Project-memory previews are ephemeral. Only an explicit save advances the input snapshot."""
from pathlib import Path
import secrets

import model_api


class MemoryUpdates:
    def __init__(self, store, home: Path):
        self.store = store
        self.home = home
        self.clear()

    def clear(self):
        self._review = None

    def _batch(self, data):
        context = self.store.memory_input(data.get("projectId"))
        if context["revision"] != data.get("revision"):
            raise ValueError("笔记已变化，请重新打开项目。")
        # Keep the model input and the bookkeeping in sync, even for long notes.
        notes = context["notes"][:50]
        while notes and len(model_api.memory_payload(
                context["project"], context["current"], notes, context["removedIds"])) > 60_000:
            notes.pop()
        if not notes and context["notes"]:
            raise ValueError("单条笔记内容过长，请先精简正文。")
        context["notes"] = notes
        return context

    def info(self, data):
        context = self._batch(data)
        return {"noteIds": [n["id"] for n in context["notes"]],
                "removedCount": len(context["removedIds"]), "pendingCount": context["pendingCount"]}

    def preview(self, data, token):
        context = self._batch(data)
        if not context["pendingCount"]:
            raise ValueError("项目笔记没有新变化。")
        fields = model_api.update_memory(self.home, context["project"], context["current"],
                                         context["notes"], context["removedIds"])
        preview = secrets.token_urlsafe(24)
        self._review = (token, preview, data["projectId"], context["revision"],
                        [n["id"] for n in context["notes"]])
        return {"fields": fields, "previewId": preview}

    def save(self, data, token):
        record = {k: data.get(k) for k in ("projectId", "revision", "fields", "mode")}
        if record["mode"] == "ai":
            review = self._review
            if not review or review[:4] != (token, data.get("previewId"), record["projectId"], record["revision"]):
                raise ValueError("建议已过期，请重新生成。")
            record["consumedIds"] = review[4]
        elif record["mode"] != "manual":
            raise ValueError("请选择编辑或确认 AI 建议。")
        state = self.store.change("memory.save", record)
        self.clear()
        return state
