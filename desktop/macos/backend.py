"""Entry point for the app's bundled, loopback-only server."""
import os
import ssl
import certifi
import server

if __name__ == "__main__":
    # A Finder launch has no Homebrew or development-machine certificate paths.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    if not ssl.create_default_context().get_ca_certs():
        raise RuntimeError("Missing CA certificates")
    server.main()
