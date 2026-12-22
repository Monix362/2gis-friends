import json
import re
from datetime import datetime
from pathlib import Path

from mitmproxy import http

HOSTS = ("2gis", "dgis", "2gis-chat", "sharing")
SKIP_HOSTS = re.compile(r"(tile\d*\.|photo\.|disk\.|mapgl\.|styles\.|keys\.|bss\.|cachizer|d-assets|"
                        r"traffic|catalog\.api|advisor|stat\.|metrics|crashlytics|sentry|appsflyer|firebase)")
SKIP_PATH = re.compile(r"/(metrics|log|bss-ext|tiles?)\b")
OUT = Path(__file__).with_name("capture.log")

SECRET_HEADERS = {"authorization", "token", "cookie", "set-cookie", "x-auth-token", "auth-token"}
SECRET_KEYS = re.compile(r"(token|access|refresh|secret|password|session|cookie|phone)", re.I)


def _log_incoming_ws(host: str) -> bool:
    return "zond" not in host


def _mask(v: str) -> str:
    return v[:4] + "…REDACTED" if v else v


def _redact_obj(o):
    if isinstance(o, dict):
        return {k: (_mask(str(v)) if SECRET_KEYS.search(k) and isinstance(v, (str, int)) else _redact_obj(v))
                for k, v in o.items()}
    if isinstance(o, list):
        return [_redact_obj(x) for x in o]
    return o


def _body(raw: bytes | None) -> str:
    if not raw:
        return ""
    text = raw.decode("utf-8", "replace")
    try:
        return json.dumps(_redact_obj(json.loads(text)), ensure_ascii=False)[:3000]
    except ValueError:
        return re.sub(r"(token|access_token)=[^&\s]+", r"\1=REDACTED", text)[:3000]


def _url(flow: http.HTTPFlow) -> str:
    return re.sub(r"((?:access_)?token=)[^&]+", r"\1REDACTED", flow.request.pretty_url)


def _headers(h) -> dict:
    return {k: ("REDACTED" if k.lower() in SECRET_HEADERS else v) for k, v in h.items()}


def _write(lines: list[str]) -> None:
    with OUT.open("a", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n\n")


def _interesting(flow: http.HTTPFlow) -> bool:
    host = flow.request.pretty_host
    return (any(h in host for h in HOSTS) and not SKIP_HOSTS.search(host)
            and not SKIP_PATH.search(flow.request.path))


def response(flow: http.HTTPFlow) -> None:
    if not _interesting(flow):
        return
    ts = datetime.now().strftime("%H:%M:%S")
    _write([
        f"=== {ts} {flow.request.method} {_url(flow)} -> {flow.response.status_code if flow.response else '?'}",
        f"req headers: {json.dumps(_headers(flow.request.headers), ensure_ascii=False)}",
        f"req body:    {_body(flow.request.get_content(strict=False))}",
        f"resp body:   {_body(flow.response.get_content(strict=False) if flow.response else None)}",
    ])


def websocket_message(flow: http.HTTPFlow) -> None:
    if not _interesting(flow) or not flow.websocket:
        return
    msg = flow.websocket.messages[-1]
    if not msg.from_client and not _log_incoming_ws(flow.request.pretty_host):
        return
    direction = "SEND" if msg.from_client else "RECV"
    _write([f"=== {datetime.now():%H:%M:%S} WS {direction} {_url(flow)}", f"msg: {_body(msg.content)}"])


def websocket_start(flow: http.HTTPFlow) -> None:
    if _interesting(flow):
        _write([f"=== {datetime.now():%H:%M:%S} WS OPEN {_url(flow)}",
                f"req headers: {json.dumps(_headers(flow.request.headers), ensure_ascii=False)}"])
