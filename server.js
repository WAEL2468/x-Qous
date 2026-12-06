const express = require("express"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

const FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const ADMIN = process.env.ADMIN_PIN || "9999";   // CHANGE on your host
const DRIVER = process.env.DRIVER_PIN || "1234"; // CHANGE on your host

const DEF = { cfg: { base: 15, perKm: 4, min: 20, free: 500, share: 80, minPerKm: 3 }, nid: 1, orders: [],
  drivers: ["أحمد", "محمود"],
  rests: [
    { id: 1, n: "برجر هاوس", e: "🍔", d: 1.2, prep: 15, items: [["برجر كلاسيك", 95], ["بطاطس", 35], ["كولا", 20]] },
    { id: 2, n: "بيتزا نابولي", e: "🍕", d: 3.5, prep: 20, items: [["مارجريتا", 120], ["بيبروني", 150], ["سلطة", 40]] },
    { id: 3, n: "شاورما الأصيل", e: "🥙", d: 5, prep: 15, items: [["ساندوتش شاورما", 70], ["طبق فراخ", 130], ["عصير", 25]] }] };
let D; try { D = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { D = DEF; }
const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(D)); } catch (e) { console.error("save failed", e.message); } };

const role = (req) => { const p = req.get("x-pin"); return p === ADMIN ? "admin" : p === DRIVER ? "driver" : null; };
const need = (r) => (req, res, next) => {
  const x = role(req);
  if (!x || (r === "admin" && x !== "admin")) return res.status(401).json({ error: "الرقم السري غلط" });
  req.role = x; next();
};
const str = (s, n) => String(s == null ? "" : s).trim().slice(0, n);
const num = (v, d) => (Number.isFinite(+v) ? +v : d);

function quote(r, sub) {
  const c = D.cfg, raw = Math.max(c.min, Math.round(c.base + r.d * c.perKm));
  const fee = c.free && sub >= c.free ? 0 : raw, eta = r.prep + Math.round(r.d * c.minPerKm);
  return { fee, eta, etaMax: eta + 10, total: sub + fee, courier: Math.round(raw * c.share / 100) };
}
const pub = (o) => ({ id: o.id, code: o.code, rest: o.rest, status: o.status, driver: o.driver, eta: o.eta, etaMax: o.etaMax, total: o.total, photo: o.photo });

app.get("/api/data", (req, res) => res.json({ cfg: D.cfg, rests: D.rests, drivers: D.drivers }));

app.post("/api/orders", (req, res) => {
  const b = req.body || {}, r = D.rests.find((x) => x.id === b.rest);
  if (!r) return res.status(400).json({ error: "المطعم مش موجود" });
  const cust = { name: str(b.cust && b.cust.name, 60), phone: str(b.cust && b.cust.phone, 20), addr: str(b.cust && b.cust.addr, 200) };
  if (!cust.name || !cust.phone || !cust.addr) return res.status(400).json({ error: "اكتب الاسم والموبايل والعنوان" });
  let sub = 0; const items = [];
  for (const it of Array.isArray(b.items) ? b.items : []) {
    const m = r.items[it.i], q = Math.floor(+it.q);
    if (!m || !(q >= 1 && q <= 50)) return res.status(400).json({ error: "صنف غلط" });
    sub += m[1] * q; items.push({ n: m[0], q, p: m[1] });
  }
  if (!items.length) return res.status(400).json({ error: "السلة فاضية" });
  const q = quote(r, sub);
  const o = { id: D.nid++, code: crypto.randomBytes(6).toString("hex"), rest: r.n, cust, items, sub, ...q, status: "new", time: Date.now() };
  D.orders.push(o); save(); res.status(201).json(pub(o));
});

app.get("/api/track/:code", (req, res) => {
  const o = D.orders.find((x) => x.code === req.params.code);
  o ? res.json(pub(o)) : res.status(404).json({ error: "الطلب مش موجود" });
});

app.get("/api/orders", need(), (req, res) =>
  res.json(D.orders.map((o) => (req.role === "admin" ? o : { ...o, photo: undefined, code: undefined }))));

app.post("/api/orders/:id/take", need(), (req, res) => {
  const o = D.orders.find((x) => x.id == req.params.id), d = str(req.body.driver, 40);
  if (!o || o.status !== "new") return res.status(400).json({ error: "الطلب مش متاح" });
  if (!D.drivers.includes(d)) return res.status(400).json({ error: "سائق غير معروف" });
  o.status = "taken"; o.driver = d; save(); res.json({ ok: true });
});

app.post("/api/orders/:id/deliver", need(), (req, res) => {
  const o = D.orders.find((x) => x.id == req.params.id), p = req.body.photo;
  if (!o || o.status !== "taken") return res.status(400).json({ error: "الطلب مش شغال" });
  if (typeof p !== "string" || !p.startsWith("data:image/jpeg;base64,") || p.length > 600000)
    return res.status(400).json({ error: "صورة التسليم مطلوبة" });
  o.photo = p; o.status = "done"; o.doneAt = Date.now(); save(); res.json({ ok: true });
});

app.get("/api/admin/check", need("admin"), (req, res) => res.json({ ok: true }));

app.put("/api/admin", need("admin"), (req, res) => {
  const b = req.body || {};
  if (b.cfg) for (const k of Object.keys(D.cfg)) D.cfg[k] = Math.max(0, num(b.cfg[k], D.cfg[k]));
  if (Array.isArray(b.rests)) D.rests = b.rests.slice(0, 200).map((r, i) => ({
    id: num(r.id, Date.now() + i), n: str(r.n, 60), e: str(r.e, 8) || "🍽️", d: Math.max(0, num(r.d, 1)), prep: Math.max(0, num(r.prep, 15)),
    items: (Array.isArray(r.items) ? r.items : []).slice(0, 200).map((x) => [str(x[0], 80), Math.max(0, num(x[1], 0))]) })).filter((r) => r.n);
  if (Array.isArray(b.drivers)) D.drivers = b.drivers.map((x) => str(x, 40)).filter(Boolean).slice(0, 100);
  save(); res.json({ ok: true });
});

app.listen(process.env.PORT || 3000, () => console.log("Site on port " + (process.env.PORT || 3000)));
