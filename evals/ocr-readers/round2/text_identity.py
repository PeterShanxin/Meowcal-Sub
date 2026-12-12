"""Keep versioned text identities reproducible across Git checkout line endings."""
import hashlib


def text_ids(path):
    data = path.read_bytes().replace(b"\r\n", b"\n")
    variants = [data, data.replace(b"\n", b"\r\n")]
    if data.endswith(b"\n"):
        # Earlier PowerShell fixtures had CRLF internally and a final LF.
        variants.append(data[:-1].replace(b"\n", b"\r\n")+b"\n")
    return tuple(hashlib.sha256(v).hexdigest() for v in variants)
