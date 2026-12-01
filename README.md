# ✈️ Aviation Planner v2: แอปวางแผนการบินแบบออฟไลน์ (PWA)

> เครื่องมือช่วยวางแผนการบินส่วนตัว ใช้ได้ทั้งคอมพิวเตอร์และมือถือ ทำงานออฟไลน์ได้ และ**อัปเดตข้อมูลเองอัตโนมัติเมื่อออนไลน์** ไม่มีค่าใช้จ่ายและไม่ใช้เครดิต ระบบหลักไม่ต้องใช้ API key
> **ข้อมูลในแอปนี้ไม่ใช่ข้อมูลการบินที่ได้รับการรับรอง** ต้องตรวจกับ AIP, NOTAM, ข้อมูลอุตุนิยมวิทยาทางการ, ชาร์ตฉบับปัจจุบัน และ POH/AFM ทุกครั้ง (PIC รับผิดชอบตาม ICAO Annex 2 และ Annex 6)

## ภาษาไทย

### ฟีเจอร์
| หน้า | ความสามารถ |
|---|---|
| 🗂️ ทริป | สร้าง ทำสำเนา หรือลบทริป แต่ละทริปเก็บเส้นทาง แผนน้ำมัน W&B เวลาจริง FPL และบันทึกของทริปนั้น |
| 🗺️ เส้นทาง | **แผนที่:** Leaflet พร้อม OSM, ดาวเทียม Esri และ OpenTopoMap<br>**เพิ่มจุด:** ใช้รหัส ICAO/IATA/ชื่อสนามบิน (OurAirports ~49,700 แห่ง), **navaid** (VOR/DME/NDB 11,000 สถานี ใช้เป็น waypoint ได้), พิกัดแบบทศนิยมหรือ DMS หรือคลิกบนแผนที่<br>**ชั้นข้อมูล:** แสดง navaid ในมุมมอง, ชั้น **Airspace จาก openAIP** (ไม่บังคับ, cache ไว้ใช้ออฟไลน์), ชั้น **SIGMET** และหมุด TOC/TOD<br>**GPS สด** (ใช้ได้ออฟไลน์): แสดงตำแหน่ง, เส้นทางที่บินจริง, GS, TRK/DTK, XTK, track error และ ETE/ETA ใหม่ไปจุดถัดไปและปลายทาง<br>**แผนที่ออฟไลน์:** ดาวน์โหลดพื้นที่ตามแนวเส้นทางเก็บไว้ใช้ |
| 🧭 Nav Log | **ตาราง:** TC, Var (WMM2025), W/V, WCA, TH, MH, GS, ETE/ETA และ **ATA** (กรอกขณะบิน)<br>**กลางคืน:** ธง 🌙 ที่ ETA ซึ่งตกช่วงกลางคืนตามนิยาม ICAO (หลัง evening civil twilight)<br>**ลมพยากรณ์ตามความสูง:** จาก Open-Meteo ส่ง 1 request ต่อทั้งเส้นทาง<br>**ภูมิประเทศ/MSA:** ดึงแล้วเก็บ cache<br>**Climb/Cruise/Descent profile:** แสดง **TOC/TOD**, เวลาและน้ำมันของช่วงไต่และร่อน และเตือนเมื่อขาสั้นเกินกว่าจะถึงระดับที่วางแผน<br>**ดวงอาทิตย์:** sunrise/sunset/civil twilight ที่ต้นทางและปลายทาง<br>**อื่นๆ:** Doghouse, แผนน้ำมัน ICAO Annex 6 และพิมพ์/บันทึก PDF |
| 🌦️ อากาศ | **METAR/TAF:** แบบถอดความภาษาไทยคู่กับ raw, สี flight category (VFR/MVFR/IFR/LIFR) และ TAF แยกช่วง (BECMG/TEMPO/FM)<br>**อายุข้อมูล:** แสดงอายุและเตือนเมื่อข้อมูลเก่า<br>**SIGMET/PIREP:** SIGMET ที่ **ตัดเส้นทาง** ถูกเน้นสี และมี PIREP ใกล้เส้นทาง<br>**NOTAM:** ผ่าน FAA API (ไม่บังคับ) พร้อมลิงก์แหล่งทางการ<br>**ออฟไลน์:** ใช้ข้อมูลที่เก็บไว้ได้ |
| 🛬 สนามบิน | **ข้อมูลสนามบิน:** runway (ยาว/กว้าง/พื้นผิว/ไฟ/QFU/TORA-LDA โดยประมาณ), ความถี่, navaid ใกล้เคียง พร้อม radial/ระยะ, sunrise/sunset และ METAR<br>**ค้นหาสนามบินสำรอง/สนามใกล้สุด:** กรองตามรัศมี ความยาว runway, paved, ไฟ, ประเภท และรหัส ICAO แสดง ETE/fuel และ category อากาศ มีปุ่ม "ตั้งเป็น Alternate" |
| ⚖️ W&B | โปรไฟล์เครื่องบิน (stations, envelope), ข้อมูล climb/descent สำหรับ TOC/TOD และค่า FPL เริ่มต้น (type/wake/equipment) |
| 🛫 Perf | **ตาราง POH:** Takeoff/Landing ตามน้ำหนัก × pressure altitude × อุณหภูมิ คำนวณแบบ **trilinear interpolation** และเตือนเมื่อออกนอกตาราง<br>**ตัวคูณแก้ไข:** headwind/tailwind, หญ้า/หญ้าเปียก, slope และ safety factor (ค่าเริ่มต้น 1.33 / 1.43)<br>**ข้อมูลสนาม:** โหลด runway จากฐานข้อมูล เลือกปลายที่ลมดีสุด และใช้ METAR ล่าสุด (QNH/OAT/ลม)<br>**ผลลัพธ์:** เทียบกับ TORA/LDA |
| 📄 FPL | **ICAO FPL:** สร้างข้อความตาม Doc 4444 Appendix 2 (Items 7–19, เส้นทาง DCT + navaid/พิกัดแบบ ICAO, EET, DOF/REG/RMK, E/ endurance) พร้อมปุ่มคัดลอกและคำเตือน<br>**Briefing pack:** พิมพ์ได้ในชุดเดียว (FPL, nav log + TOC/TOD, น้ำมัน, W&B, METAR/TAF/NOTAM ที่ cache ไว้, ผู้ติดต่อ/การประสาน/checklist และเวลาดวงอาทิตย์) |
| 📖 Logbook | **เวลาจริง:** off/takeoff/landing/on-block, น้ำมันที่ใช้จริงเทียบแผน, block/air time<br>**สร้างรายการ logbook:** คำนวณเวลากลางคืนจาก civil twilight ให้อัตโนมัติ แก้ไขได้ และซิงค์ข้ามอุปกรณ์<br>**ส่งออก:** CSV แบบ **EASA (Part-FCL.050)** และ **FAA (14 CFR 61.51)** |
| 📒 บันทึก, 🧮 คำนวณ | เหมือน v1 (สถานที่/ผู้ติดต่อ/การประสาน/checklist และเครื่องคิดเลขกับคลังสูตร 37 สูตร) |
| ⚙️ ตั้งค่า | **แผงสถานะข้อมูล:** แหล่ง, จำนวน, วันที่ข้อมูล, ตรวจล่าสุด และหมายเหตุ AIRAC รอบปัจจุบัน<br>**การอัปเดต:** ปุ่ม "อัปเดตข้อมูลทั้งหมดเดี๋ยวนี้"<br>**Key ไม่บังคับ:** proxy, openAIP key และ FAA key (เก็บเฉพาะในเครื่อง)<br>**อื่นๆ:** Backup และ Gist sync |

### อัปเดตข้อมูลอัตโนมัติเมื่อออนไลน์ (ฟรีทั้งหมด)
ตัวจัดตารางใน `src/lib/autoupdate.ts` ทำงานตอนเปิดแอป, ตอนกลับมาออนไลน์, ตอนสลับกลับมาที่แท็บ และทุก 5 นาทีขณะเปิดแอป โดยเคารพ rate limit ของบริการฟรี:

| ข้อมูล | ความถี่ | วิธี |
|---|---|---|
| METAR/TAF ของสนามบินในทริป/ที่พิมพ์ + SIGMET/PIREP | ทุก ~10 นาที **เฉพาะตอนเปิดแอปและแท็บแสดงอยู่** (หยุดเมื่อซ่อนแท็บ) | Worker ของแอป (สด, ทุกสนามบินทั่วโลก) → snapshot สาขา `wx-data` (GitHub Actions ทุก 30 นาที) → สำเนาในเว็บ `wx/latest.json` |
| ภูมิประเทศของขาที่ยังไม่มีข้อมูล | ทุกรอบ (สูงสุด 6 ขา/รอบ) | Open-Meteo Elevation |
| Airspace ตามแนวเส้นทาง | ทุก 6 ชม. (ถ้ามี key) | openAIP เป็นช่อง 2°×2° แต่ละช่องอายุ 7 วัน |
| สนามบิน/runway/ความถี่/navaid | ตรวจวันละครั้ง | `HEAD` ดู Last-Modified ของ OurAirports แล้วดาวน์โหลดเมื่อเปลี่ยนและข้อมูลในเครื่องเก่ากว่า N วัน (ค่าเริ่มต้น 7 วัน) แยกวิเคราะห์ใน Web Worker แล้วเก็บใน IndexedDB **ไม่แทนที่** ถ้าข้อมูลใหม่มีน้อยกว่า 80% ของเดิม |
| ตัวแอป | ทุกชั่วโมง | ตรวจ service worker แล้วแสดงแถบ "มีเวอร์ชันใหม่ – อัปเดตเดี๋ยวนี้" (ไม่บังคับรีโหลดกลางงาน) |

### อากาศ: Worker สด + GitHub สำรอง (ฟรีทั้งหมด)
`aviationweather.gov` (NOAA) **ไม่อนุญาต CORS** เบราว์เซอร์จึงเรียกตรงไม่ได้ แอปจึงดึงอากาศตามลำดับนี้:
1. **Worker ของแอป** `https://aviation-wx-proxy.clipboard-k7m2.workers.dev` (Cloudflare Workers **Free plan**, workers.dev, ไม่มี billing/KV/R2): ดึง NOAA ตอนที่มีคนใช้แอป ได้ทุกรหัส ICAO ทั่วโลก, allowlist เฉพาะ `metar`, `taf`, `isigmet`, `airsigmet`, `pirep`, ตรวจรูปแบบ input, CORS เฉพาะ `https://lalune210.github.io` (และ localhost สำหรับทดสอบ), cache ด้วย Cache API (METAR 5 นาที, TAF 30 นาที, SIGMET/PIREP 10 นาที) จึงใช้ quota 100,000 request/วัน น้อยมาก โค้ดอยู่ที่ `proxy/cloudflare-worker.js`
2. **Snapshot สำรองจาก GitHub Actions:** `.github/workflows/weather.yml` รันทุก 30 นาที (`7,37 * * * *`, กดรันเองได้) ดึงสนามบินใน `wx-config.json` แล้วเขียนไฟล์ `latest.json` ลงสาขา `wx-data` (cron ของ GitHub ทำงานแบบ best-effort อาจช้าหรือข้ามบางรอบ)
3. **สำเนาในเว็บ** `wx/latest.json` ที่สร้างตอน deploy (ใช้ออฟไลน์ผ่าน service worker)


### NOTAM
ไม่มีแหล่ง NOTAM สากลที่ฟรีและไม่ต้องใช้ key ถ้าต้องการดู NOTAM ในแอป ให้สมัคร **FAA NOTAM API** ฟรี (api.faa.gov) แล้วใส่ client_id/secret ที่หน้าตั้งค่า (ต้องใช้ proxy ของคุณเอง เพราะ Worker ของแอปไม่ส่งต่อ FAA) ข้อมูลครอบคลุมสหรัฐฯ เป็นหลัก ส่วนต่างประเทศอาจไม่ครบ ในแอปมีลิงก์แหล่งทางการ: CAAT eAIP, AEROTHAI AIS, FAA NOTAM Search, ICAO API Data Service และ EAD Basic

### การทำงานออฟไลน์และการซิงค์
* **Service worker:** precache ตัวแอปและชุดข้อมูลทั้ง 4 (~2.5 MB gzip) ส่วน `wx/latest.json` ใช้แบบ network-first
* **IndexedDB:** synced stores คือ `trips`, `aircraft`, `formulas`, `logbook` ส่วนข้อมูลเฉพาะเครื่องคือ cache อากาศ, NOTAM, airspace, ภูมิประเทศ, เส้นทาง GPS, ชุดข้อมูลที่อัปเดต และ key
* **Gist sync:** ทำงานเหมือน v1 และตอนนี้รวม logbook ด้วย **token, proxy URL, openAIP key และ FAA key ไม่ถูกส่งออก/ซิงค์**

### Deploy ฟรีบน GitHub Pages (บัญชี `lalune210`, คุณ deploy เอง)
1. สร้าง repo `lalune210/aviation-planner` แล้ว push โฟลเดอร์นี้ (ไม่รวม `node_modules`)
2. ไปที่ Settings → Pages → Source: **GitHub Actions**
3. workflow `deploy.yml` จะทดสอบ build แล้ว deploy `app/` (และ build ใหม่ทุก 6 ชม.) ส่วน `weather.yml` อัปเดต snapshot ทุก 30 นาที
   * Pages ฟรีต้องเป็น public repo ซึ่งได้ Actions minutes ฟรีไม่จำกัด
   * GitHub จะหยุด schedule ถ้า repo ไม่มีความเคลื่อนไหว 60 วัน
4. Worker อากาศ deploy แล้วที่ `https://aviation-wx-proxy.clipboard-k7m2.workers.dev` (แก้ไข/deploy ใหม่ได้ตาม `proxy/README.md`)

### พัฒนาต่อ
```bash
npm install
npm run dev          # dev server
npm test             # unit tests (35 tests)
npm run build        # dist/ -> app/ + precache list
npm run preview      # http://localhost:4791
npm run datasets     # สร้าง public/data/*.json ใหม่จาก OurAirports
npm run wx           # สร้าง app/wx/latest.json (snapshot อากาศ)
npm run test:proxy   # ทดสอบ Cloudflare Worker ด้วย mock (ไม่ deploy)
node tests/e2e.mjs; node tests/e2e-v2.mjs; node tests/sync-e2e.mjs   # headless Chrome (เสิร์ฟ app/ ที่ :4791)
```

### ข้อจำกัด
* **OurAirports:** เป็นข้อมูลชุมชน **ไม่ใช่ AIP/AIRAC** ความถี่/runway/navaid อาจล้าสมัย และ TORA/LDA เป็นค่าประมาณ (ดู AIP AD 2.12/2.13)
* **Airspace (openAIP):** ต้องใช้ key ฟรีของคุณเอง สัญญาอนุญาต CC BY-NC เป็นข้อมูลชุมชน และต้องตรวจกับ AIP ENR 2/5
* **อากาศ:** สดผ่าน Worker · ถ้า Worker ใช้ไม่ได้ snapshot สำรองมีเฉพาะสนามบินใน `wx-config.json` และอาจเก่า ~30–60 นาที · PIREP มีมากในสหรัฐฯ
* **NOTAM:** ไม่มีแหล่งฟรีแบบไม่ต้องใช้ key (ดูด้านบน)
* **Performance:** ใช้ตารางที่คุณกรอกจาก POH เท่านั้น ค่าตัวอย่าง C172 เป็นค่าสาธิต · ไม่ extrapolate เกินน้ำหนักสูงสุดของตาราง · ตัวคูณเป็นแบบ POH ทั่วไป และควรตั้งให้ตรงกับเครื่องของคุณ
* **ลมพยากรณ์ (Open-Meteo):** ใช้ model GFS/ICON (ไม่ใช่ WAFS) จึงเป็นค่าประมาณสำหรับวางแผน
* **ภูมิประเทศ:** DEM ~90 m ไม่รวมสิ่งกีดขวาง
* **TOC/TOD:** ใช้ TAS/อัตราไต่/ร่อนคงที่ ไม่รวมผลของลมในช่วงไต่
* **GPS:** ความแม่นยำขึ้นกับอุปกรณ์ ใช้ประกอบเท่านั้น ไม่ใช่ระบบนำร่องที่ได้รับการรับรอง
* **FPL:** แอปไม่ได้ยื่น FPL ให้ ต้องยื่นผ่านช่องทางของรัฐ (เช่น AEROTHAI) และตรวจ Item 10/18 ตาม AIP ENR 1.10
* **ข้อจำกัดเดิมจาก v1:** ขา TC เป็น great-circle initial course, ซิงค์เป็น LWW ทั้งรายการ และ OSM ไม่อนุญาต bulk download

---

## English

**Aviation Planner v2** is an offline-first PWA for flight preparation. Everything is free; keys for openAIP and FAA NOTAM are optional, user-supplied and stored on the device only.

**Features**
* **Planning:** route maps with offline tiles; airports and **navaids as waypoints**; nav log with WMM variation, wind triangle, **forecast winds aloft**, terrain/MSA and **ATA**; a **🌙 night flag** using the ICAO civil-twilight definition; **climb/cruise/descent profile with TOC/TOD**; doghouse; ICAO Annex 6 fuel plan; W&B.
* **Weather and NOTAM:** **METAR/TAF decoded + raw** with flight-category colours and age warnings, **SIGMETs intersecting the route**, PIREPs, and NOTAM (optional FAA API) plus official links.
* **Airports:** runways, frequencies, nearby navaids, sun times, and an **alternate finder** (radius, runway length, paved/lit, type).
* **Performance:** **takeoff/landing from POH tables** with trilinear interpolation, wind/surface/slope factors and safety factors, compared with TORA/LDA.
* **Documents and records:** **ICAO FPL generator** (Doc 4444 App 2) and a printable **briefing pack**; **logbook** with block/air/night time and **EASA/FAA CSV**.
* **In flight:** **live GPS** with XTK, track error and updated ETA, offline.
* **Airspace and other tools:** **openAIP airspace overlay** cached offline; calculator with a formula library; notes.

**Auto-update when online.** This runs on open, on reconnect, when the tab becomes visible and every 5 minutes, within free-tier limits:
* **Weather:** every ~10 min, only while the app is open and the tab is visible (paused when hidden).
* **Terrain:** missing terrain is filled in.
* **Airspace:** every 6 h (with a key).
* **OurAirports datasets:** a daily `HEAD` Last-Modified check; the download happens only when the data changed and the local copy is older than N days. It is parsed in a worker, stored in IndexedDB, and refused if the new data has fewer than 80% of the current rows.
* **App:** an hourly service-worker check with an "update available" banner.
* **Status panel:** Settings shows each source, record counts, dates, the last check and the current AIRAC cycle. It notes that OurAirports is not AIRAC data.

**Weather path.** aviationweather.gov sends no CORS headers. The app tries these in order:
1. The app's **Cloudflare Worker** `https://aviation-wx-proxy.clipboard-k7m2.workers.dev` (Workers Free plan, workers.dev only, no KV/R2/billing). It fetches NOAA on demand for any ICAO station, allows only `metar`/`taf`/`isigmet`/`airsigmet`/`pirep`, validates input, allows CORS only from `https://lalune210.github.io` (and localhost), and caches with the Cache API (METAR 5 min, TAF 30 min, SIGMET/PIREP 10 min). A custom proxy URL in Settings overrides it.
2. The **`wx-data` branch** snapshot written by `.github/workflows/weather.yml` every 30 minutes (cron `7,37 * * * *`, best-effort) for the stations in `wx-config.json`.
3. The same-origin **`wx/latest.json`** built into each deploy (kept offline by the service worker).

### Project layout
```
src/pages/   trips, route (map, navaids, airspace, SIGMET, GPS), navlog (TOC/TOD, winds, sun), wx, airport (alternate finder),
             wb, perf, fpl (FPL + briefing pack), log (logbook), notes, calc, settings (data status, keys)
src/lib/     nav, plan (TOC/TOD, night), wb, perf, sun, fpl, metar, weather, airspace, gps, logbook, airac, ourairports,
             datasets (+ dataset-worker), airports, autoupdate, db, merge, sync, magvar, elevation, tiles, expr, formulas
public/      sw.js, manifest, icons, data/{airports,runways,frequencies,navaids,meta}.json
scripts/     build-datasets.mjs, fetch-weather.mjs, postbuild.mjs, make-icons.py
proxy/       cloudflare-worker.js (deployed: aviation-wx-proxy.clipboard-k7m2.workers.dev), wrangler.toml, README.md, test-worker.mjs
tests/       *.test.ts (unit), e2e.mjs, e2e-v2.mjs (all external APIs mocked), sync-e2e.mjs (mocked GitHub API)
app/         built static app (generated by `npm run build`, not committed; CI deploys it)
```

### Data sources & free-use terms
| Source | Used for | Terms / limits |
|---|---|---|
| OurAirports (davidmegginson.github.io/ourairports-data) | airports, runways, frequencies, navaids | Public domain; community data, not AIRAC |
| NOAA aviationweather.gov Data API | METAR, TAF, SIGMET, PIREP | US-government public data; ~100 req/min fair use; no CORS |
| Open-Meteo forecast + elevation | winds/temps aloft, terrain | Free for non-commercial use, no key (~10,000 calls/day, 600/min); Copernicus DEM CC-BY 4.0 |
| openAIP (optional, your key) | airspace | Free account; data CC BY-NC 4.0 |
| FAA NOTAM API (optional, your key, via proxy) | NOTAM | Free registration; mainly US coverage |
| Cloudflare Workers Free plan | weather Worker (CORS proxy for NOAA) | 100,000 requests/day; edge-cached |
| GitHub Pages + Actions | hosting, weather snapshot | Free for public repos; schedules pause after 60 days of inactivity |
| NOAA WMM2025, © OpenStreetMap (ODbL), Esri World Imagery, OpenTopoMap (CC-BY-SA), Leaflet (BSD-2) | variation, maps | as stated |

### Tests
* **Unit (`npm test`, 35 tests):**
  * v1 math;
  * perf interpolation and factors;
  * sun times against astral reference values (VTBS, within 2 min);
  * ICAO night, polar cases;
  * TOC/TOD (0→6000 ft @ 650 fpm = 9.23 min / 11.5 NM);
  * FPL item formats and full message;
  * METAR decode and categories, TAF split;
  * cross-track;
  * logbook CSV;
  * winds interpolation;
  * OurAirports CSV;
  * AIRAC numbering.
* **`tests/e2e-v2.mjs`:** headless Chrome with every external service mocked (fake proxy, openAIP, FAA, Open-Meteo, OurAirports, mocked geolocation). It then re-checks offline through the service worker.
* **`tests/e2e.mjs` and `tests/sync-e2e.mjs`:** the v1 flows.
* **`proxy/test-worker.mjs`:** the worker run against mocked upstreams.

### Limitations
See the Thai section above. The data is not official AIP/AIRAC data. Live weather comes through the Worker; the GitHub snapshot is the fallback. NOTAM has no free keyless source. Performance results are only as good as your POH tables. Winds come from NWP models, not WAFS. GPS is an aid only. The app does not file flight plans.
