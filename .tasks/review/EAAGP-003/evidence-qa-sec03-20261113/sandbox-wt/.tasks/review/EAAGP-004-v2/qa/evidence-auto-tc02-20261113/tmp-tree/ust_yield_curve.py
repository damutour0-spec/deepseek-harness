# -*- coding: utf-8 -*-
"""
绘制美债收益率曲线 (US Treasury Yield Curve)
数据源: 美国财政部 Daily Treasury Par Yield Curve Rates API
"""
import sys
import json
import urllib.request
import xml.etree.ElementTree as ET

# ---------- 1. 获取数据 ----------
DATA_URL = ("https://home.treasury.gov/resource-center/data-chart-center/"
            "interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=2026")

def fetch_yield_curves():
    """从财政部API获取2026年所有交易日的收益率曲线"""
    req = urllib.request.Request(DATA_URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        xml_text = resp.read().decode("utf-8")
    root = ET.fromstring(xml_text)
    entries = root.findall("{http://www.w3.org/2005/Atom}entry")
    curves = []
    for e in entries:
        props = e.find("{http://www.w3.org/2005/Atom}content").find(
            "{http://schemas.microsoft.com/ado/2007/08/dataservices/metadata}properties")
        rec = {}
        for p in props:
            rec[p.tag.split("}")[-1]] = p.text
        curves.append(rec)
    curves.sort(key=lambda x: x.get("NEW_DATE", ""))
    return curves

def main():
    try:
        curves = fetch_yield_curves()
    except Exception as exc:
        print("数据获取失败:", exc)
        sys.exit(1)

    # 最近6个交易日
    recent = curves[-6:]
    print("最近6个交易日:")
    for c in recent:
        print(c.get("NEW_DATE")[:10],
              "5Y:", c.get("BC_5YEAR"),
              "10Y:", c.get("BC_10YEAR"),
              "30Y:", c.get("BC_30YEAR"))

    # 保存原始数据供绘图使用
    with open(r"E:\work\deepseek harness\ust_data.json", "w", encoding="utf-8") as f:
        json.dump(curves, f, ensure_ascii=False)
    print("\n数据已保存到 ust_data.json, 共", len(curves), "个交易日")

if __name__ == "__main__":
    main()
