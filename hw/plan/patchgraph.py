# Post-export patch: dagplan's export hard-codes "write only <output>"; blocks own several files (see blocks.json detail).
import json, sys, re
name = sys.argv[1]
P = f"/root/ai-accounts/plans/{name}"
g = json.load(open(f"{P}/graph.json")); blocks = {b["id"]: b for b in json.load(open(f"{P}/blocks.json"))["blocks"]}
n_p = n_c = 0
for n in g["nodes"]:
    b = blocks[n["id"]]
    m = re.search(r"ไฟล์ของบล็อกนี้ \([^)]*\): ([^·]+)", b.get("detail", ""))
    owns = m.group(1).strip() if m else b["output"]
    old = f"ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ {b['output']}"
    if old in n.get("prompt", ""):
        n["prompt"] = n["prompt"].replace(old, f"ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนได้เฉพาะไฟล์ของบล็อกนี้: {owns} (ต้องสร้างทุกไฟล์ที่เกณฑ์เสร็จต้องการ · ไฟล์หลักที่บล็อกถัดไปอ่าน = {b['output']})")
        n_p += 1
    if n.get("type") == "review" and "criteria" in n:
        n["criteria"] += f" · ไฟล์ของบล็อกนี้ ({owns}) ที่เกณฑ์ต้องการมีจริงครบ · ไฟล์นอกรายการนี้เป็นของบล็อกอื่น ห้ามขอให้บล็อกนี้สร้าง"
        n_c += 1
json.dump(g, open(f"{P}/graph.json", "w"), ensure_ascii=False, indent=1)
print(f"patched prompts={n_p} criteria={n_c}")
