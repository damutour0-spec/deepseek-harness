from PIL import Image, ImageDraw, ImageFont
import os
def font(sz):
 for p in ["C:/Windows/Fonts/msyh.ttc","C:/Windows/Fonts/simhei.ttf"]:
  if os.path.exists(p):
   try: return ImageFont.truetype(p, sz)
   except: pass
 return ImageFont.load_default()
W, H = 1400, 1000
img = Image.new("RGB", (W, H), "white")
d = ImageDraw.Draw(img)
f1 = font(22); f2 = font(15)
def box(x1, y1, x2, y2, title, lines):
 d.rectangle([x1, y1, x2, y2], outline="black", width=2)
 d.text((x1 + 8, y1 + 6), title, fill="black", font=f1)
 tb = d.textbbox((x1 + 8, y1 + 34), title, font=f1)
 yy = y1 + 40
 d.multiline_text((x1 + 8, yy), lines, fill="black", font=f2)
boxes = [
 ("1. Publisher Source", "RolePackage (qualified)\nsourceRolePackageDigest\nsourceContentDigest\n[Create Draft]"),
 ("2. Publisher Draft", "title, summary\ndescription, scenarios\ntags, risk, screenshotRefs\n[Save][Submit]"),
 ("3. Review Queue", "revision diff\nevidence drilldown\n[Approve][Reject+reason]"),
 ("4. Catalog", "search, filters, sort\npagination (anti-enum)\nhidden -> 404"),
 ("5. Listing Detail", "fixed version, digest\nevaluation, compatibility\nstale/UNKNOWN shown\n[Request Install]"),
 ("6. Acquisition", "targetEnvironment\ntargetInstanceSelector\ndataScope, purpose\npayloadHash\n[Submit]"),
 ("7. Approval/Deploy", "PENDING_APPROVAL\nAPPROVED -> snapshot\nRELEASED -> ready\nUNKNOWN -> reconcile"),
 ("8. Upgrade/History", "intent=UPGRADE\nnew evaluation+approval\nhistory, audit")
]
for i, (t, c) in enumerate(boxes):
 col = i % 4; row = i // 4
 x1 = 20 + col * 340; y1 = 60 + row * 260
 box(x1, y1, x1 + 320, y1 + 240, t, c)
img.save(".tasks/review/EAAGP-004/ui-preview.png")
img.save(".tasks/review/EAAGP-004/ui-preview-states.png")
print("PNG_OK")
