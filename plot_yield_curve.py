# -*- coding: utf-8 -*-
"""
美债收益率曲线图 (US Treasury Yield Curve)
绘制 2026年8月18日 (最新交易日) 的美债收益率曲线,
重点标注 5Y / 10Y / 30Y 关键点位
"""
import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
from matplotlib.ticker import MultipleLocator
from datetime import datetime

# 中文字体配置
plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "SimSun"]
plt.rcParams["axes.unicode_minus"] = False

# ---------- 加载数据 ----------
with open(r"E:\work\deepseek harness\ust_data.json", encoding="utf-8") as f:
    curves = json.load(f)

latest = curves[-1]
print("最新交易日:", latest.get("NEW_DATE"))

# 期限名称与对应的字段
tenors = [
    ("1M", "BC_1MONTH"), ("3M", "BC_3MONTH"), ("6M", "BC_6MONTH"),
    ("1Y", "BC_1YEAR"), ("2Y", "BC_2YEAR"), ("3Y", "BC_3YEAR"),
    ("5Y", "BC_5YEAR"), ("7Y", "BC_7YEAR"), ("10Y", "BC_10YEAR"),
    ("20Y", "BC_20YEAR"), ("30Y", "BC_30YEAR"),
]

# ---------- 绘图 ----------
fig, ax = plt.subplots(figsize=(11, 6.5), dpi=150)
fig.patch.set_facecolor("white")

# 用对数横轴绘制平滑曲线
import numpy as np
x_log = np.log10([0.083, 0.25, 0.5, 1, 2, 3, 5, 7, 10, 20, 30])  # 年化为年
y_arr = np.array([float(latest[k]) for _, k in tenors], dtype=float)

ax.plot(x_log, y_arr, "-o", color="#1f4e8c", linewidth=2.5,
        markersize=7, markerfacecolor="#e63946", markeredgecolor="white",
        markeredgewidth=1.2, zorder=3, label="2026-08-18 美债收益率曲线")

# 填充曲线下方区域
ax.fill_between(x_log, y_arr, y_arr.min() - 0.4, color="#1f4e8c", alpha=0.08, zorder=1)

# 标注 5Y / 10Y / 30Y 关键点位
key_points = {"5Y": "BC_5YEAR", "10Y": "BC_10YEAR", "30Y": "BC_30YEAR"}
for label, key in key_points.items():
    yv = float(latest[key])
    xv = np.log10(float(label.rstrip("Y")))
    ax.annotate(f"{label}  {yv:.2f}%",
                xy=(xv, yv), xytext=(xv + 0.08, yv + 0.13),
                fontsize=11, fontweight="bold", color="#c1121f",
                arrowprops=dict(arrowstyle="->", color="#c1121f", lw=1.3))

# 横轴刻度
ax.set_xticks(x_log)
ax.set_xticklabels([t[0] for t in tenors], fontsize=10)
ax.set_xlabel("期限 (Maturity)", fontsize=12, fontweight="bold")
ax.set_ylabel("收益率 (%)", fontsize=12, fontweight="bold")
ax.set_title("美国国债收益率曲线  (2026-08-18)\nUS Treasury Yield Curve",
             fontsize=14, fontweight="bold", pad=15)
ax.grid(True, which="both", axis="y", linestyle="--", alpha=0.4)
ax.grid(True, which="major", axis="x", linestyle="--", alpha=0.3)
ax.set_ylim(y_arr.min() - 0.5, y_arr.max() + 0.35)
ax.legend(loc="upper left", fontsize=10, framealpha=0.9)

# 副图: 近20个交易日 5Y/10Y/30Y 走势
ax2 = fig.add_axes([0.62, 0.12, 0.32, 0.30])
ax2.patch.set_alpha(0.0)
dates = []
s5, s10, s30 = [], [], []
for c in curves[-20:]:
    dates.append(datetime.strptime(c["NEW_DATE"][:10], "%Y-%m-%d"))
    s5.append(float(c["BC_5YEAR"]) if c.get("BC_5YEAR") else None)
    s10.append(float(c["BC_10YEAR"]) if c.get("BC_10YEAR") else None)
    s30.append(float(c["BC_30YEAR"]) if c.get("BC_30YEAR") else None)

ax2.plot(dates, s5, "-", color="#2a9d8f", lw=1.8, label="5Y")
ax2.plot(dates, s10, "-", color="#e76f51", lw=1.8, label="10Y")
ax2.plot(dates, s30, "-", color="#264653", lw=1.8, label="30Y")
ax2.set_title("近20个交易日走势", fontsize=9, fontweight="bold")
ax2.legend(fontsize=7, loc="upper left", frameon=False)
ax2.grid(True, linestyle="--", alpha=0.3)
ax2.xaxis.set_major_formatter(mdates.DateFormatter("%m/%d"))
for lbl in ax2.get_xticklabels():
    lbl.set_fontsize(6.5)
for lbl in ax2.get_yticklabels():
    lbl.set_fontsize(6.5)

fig.text(0.01, 0.01, "数据来源: U.S. Department of the Treasury (Daily Treasury Par Yield Curve Rates)",
         fontsize=7.5, color="#555555")

out = r"E:\work\deepseek harness\us_treasury_yield_curve.png"
fig.savefig(out, bbox_inches="tight", facecolor="white")
print("图表已保存:", out)
