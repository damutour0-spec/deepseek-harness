"""Render the proposed EAAGP-003 static UI walkthrough; no live data."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
W, H = 2200, 1560
BG = "#f3f6fb"
INK = "#17233b"
MUTED = "#5f6f86"
LINE = "#d6dfec"
WHITE = "#ffffff"
BLUE = "#2457d6"
GREEN = "#147d64"
RED = "#b4233c"
AMBER = "#9a5b00"
FONT_PATHS = [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf"]

def font(size, bold=False):
    candidates = [r"C:\Windows\Fonts\msyhbd.ttc"] if bold else []
    candidates += FONT_PATHS
    for candidate in candidates:
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            pass
    return ImageFont.load_default()

F12, F14, F16, F18, F20, F24, F30, F40 = [font(s) for s in (18, 20, 23, 25, 28, 32, 39, 48)]
B18, B22, B28 = font(25, True), font(30, True), font(37, True)
img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)

def text(x, y, value, fill=INK, f=F16):
    d.text((x, y), value, font=f, fill=fill)

def pill(x, y, value, color):
    width = d.textlength(value, font=F14) + 28
    pale = {RED: "#fff0f2", AMBER: "#fff6df", GREEN: "#eaf8f3", BLUE: "#edf2ff"}.get(color, WHITE)
    d.rounded_rectangle((x, y, x + width, y + 34), radius=17, fill=pale, outline=color, width=1)
    text(x + 14, y + 5, value, color, F14)
    return width

def panel(x, y, w, h, letter, title, subtitle, status, status_color, rows, footer, action):
    d.rounded_rectangle((x, y, x+w, y+h), radius=20, fill=WHITE, outline=LINE, width=2)
    d.rounded_rectangle((x+24, y+22, x+72, y+70), radius=12, fill=BLUE)
    text(x+38, y+30, letter, WHITE, B22)
    text(x+88, y+22, title, INK, B22)
    text(x+88, y+62, subtitle, MUTED, F14)
    pill(x+w-220, y+26, status, status_color)
    yy = y + 112
    for label, value, color in rows:
        text(x+28, yy, label, MUTED, F14)
        text(x+220, yy, value, color or INK, F16)
        yy += 43
        if yy < y+h-105:
            d.line((x+28, yy-10, x+w-28, yy-10), fill=LINE, width=1)
    d.rounded_rectangle((x+24, y+h-112, x+w-24, y+h-62), radius=10, fill="#f7f9fd")
    text(x+38, y+h-101, footer, MUTED, F14)
    d.rounded_rectangle((x+24, y+h-50, x+w-24, y+h-14), radius=9, fill=BLUE if status_color != RED else WHITE,
                        outline=BLUE if status_color != RED else RED, width=2)
    text(x+42, y+h-46, action, WHITE if status_color != RED else RED, F14)

text(64, 38, "EAAGP  权限与审计治理中心", INK, F40)
text(66, 99, "PROPOSED · 静态交互走查 · 字段与 data-contracts.schema.json 对应 · 非生产页面", MUTED, F18)
pill(1760, 54, "TEST / 模拟身份", AMBER)
pill(1760, 101, "E1～E3  NOT RUN", RED)

margin, gap = 54, 28
pw = (W - margin*2 - gap*2) // 3
ph = 610
y1, y2 = 172, 814
panel(margin, y1, pw, ph, "A", "身份与权限", "Principal · Membership · Policy", "已撤权", RED, [
    ("subjectId", "user_a  ·  kind=human", None),
    ("tenant / role", "tenant_a  ·  role_executor", None),
    ("versions", "status=4  member=6  role=8", None),
    ("Decision", "DENY / ACTION_DENIED", RED),
    ("policyDigest", "sha256:2222…2222", None),
    ("requestId", "req_revoke_001", MUTED),
], "roleVersion 7→8；旧缓存键失效；未消费审批 REVOKED", "查看 Decision 与撤权审计  →")

panel(margin+pw+gap, y1, pw, ph, "B", "审批与 RBR 轮次", "Request · Round · Execution", "参数已变化", AMBER, [
    ("approval / round", "approval_rbr_001  ·  round 1", None),
    ("rbrRoundId", "rbr_round_001", None),
    ("action", "rbr.release.rollout", None),
    ("payloadHash", "sha256:6b9a…5655", None),
    ("Decision", "APPROVED → STALE", AMBER),
    ("Execution", "0  ·  新业务调用 0", RED),
], "selector 已变：新建 round 2＋新 nonce；旧审批不可消费", "基于原参数新建申请  →")

panel(margin+(pw+gap)*2, y1, pw, ph, "C", "租约与恢复", "OfflineLease · LeaseUsage", "恢复隔离", RED, [
    ("lease / node", "lease_001  ·  node-a", None),
    ("allowedActions", "kcx.knowledge.search", None),
    ("quota / epoch", "1/2 runs  ·  epoch 7", None),
    ("TTL", "2026-11-06 06:15 UTC", None),
    ("sequence", "收到 1、3；缺少 2", RED),
    ("reconcile", "QUARANTINED", RED),
], "R3 无离线入口；离线无法即时撤权；停止新租约", "查看缺失事件与对账证据  →")

panel(margin, y2, pw, ph, "D", "审计与导出", "AuditEvent · Checkpoint · ExportJob", "下载拒绝", RED, [
    ("event / chain", "event_001  ·  sequence 1", None),
    ("eventHash", "sha256:f0b4…6893", None),
    ("externalAnchor", "worm-example:checkpoint_001", None),
    ("exportJob", "export_001  ·  READY→REVOKED", RED),
    ("includesRaw", "false  ·  metadata only", None),
    ("Decision", "READY 后撤权 / ACTION_DENIED", RED),
], "申请、生成、下载、投递逐次 PDP；拒绝下载也追加审计", "查看导出拒绝事件  →")

panel(margin+pw+gap, y2, pw, ph, "E", "无权限与拒绝原因", "安全错误 · 防枚举 · 可操作支持信息", "403 / 404", AMBER, [
    ("同租户无 Action", "403 ACTION_DENIED", RED),
    ("无 tenant 成员", "403 MEMBERSHIP_REQUIRED", RED),
    ("跨租户详情", "404 RESOURCE_NOT_FOUND", AMBER),
    ("Action 别名歧义", "403 ACTION_ALIAS_AMBIGUOUS", RED),
    ("授权服务异常", "503 AUTHORIZATION_UNAVAILABLE", RED),
    ("支持信息", "requestId + decisionId + policyDigest", MUTED),
], "不显示他租户真实归属；UI 与直接 API 使用同一 Decision", "复制 requestId 并联系管理员  →")

panel(margin+(pw+gap)*2, y2, pw, ph, "F", "外部结果 UNKNOWN", "ActionExecution · Reconciliation", "结果未知", AMBER, [
    ("executionId", "execution_001", None),
    ("approval", "APPROVED / CONSUMED", GREEN),
    ("business state", "UNKNOWN", AMBER),
    ("receipt", "businessReceiptRef = null", MUTED),
    ("reconciliation", "PENDING  ·  只查询，不重写", AMBER),
    ("requestHash", "sha256:c0f5…8f3c", None),
], "批准≠消费≠业务成功；核实结果只追加，原 UNKNOWN 保留", "按 executionId 查询业务回执  →")

text(64, 1450, "共同守卫：explicit deny 优先 · 默认拒绝 · 服务端派生 Principal／ResourceRef · 本地业务与审计同事务 · 外部调用在事务外", MUTED, F16)
text(64, 1490, "秘密只显示 secretRef；nonce 不显示明文；颜色同时配文字；UI 不是安全边界。", MUTED, F16)
img.save(ROOT / "ui-preview.png", optimize=True)
print(ROOT / "ui-preview.png")
