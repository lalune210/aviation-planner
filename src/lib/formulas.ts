// Built-in aviation formulas (read-only; user can duplicate and edit).
export interface FormulaDef { id: string; name: string; category: string; body: string; note?: string; builtin?: boolean; updatedAt?: number; deleted?: boolean }

const F = (id: string, category: string, name: string, body: string, note = ''): FormulaDef =>
  ({ id: 'builtin-' + id, category, name, body: body.trim().replace(/^\s+/gm, ''), note, builtin: true });

export const BUILTIN_FORMULAS: FormulaDef[] = [
  F('ete', 'เวลา/ระยะทาง/ความเร็ว', 'ETE จากระยะทางและ GS', `
    # dist_nm: ระยะทาง (NM)
    # gs_kt: Ground speed (kt)
    # ete_min: ETE (นาที)
    ete_min = dist_nm / gs_kt * 60`),
  F('gs', 'เวลา/ระยะทาง/ความเร็ว', 'GS จากระยะทางและเวลา', `
    # dist_nm: ระยะทาง (NM)
    # time_min: เวลา (นาที)
    gs_kt = dist_nm / (time_min / 60)`),
  F('dist', 'เวลา/ระยะทาง/ความเร็ว', 'ระยะทางจาก GS และเวลา', `
    # gs_kt: Ground speed (kt)
    # time_min: เวลา (นาที)
    dist_nm = gs_kt * time_min / 60`),
  F('fuelreq', 'น้ำมัน', 'น้ำมันที่ต้องใช้ (Fuel required)', `
    # time_min: เวลาบิน (นาที)
    # burn: อัตราสิ้นเปลือง (หน่วย/ชม.)
    # reserve_min: สำรอง (นาที) เช่น 30 หรือ 45
    trip_fuel = time_min / 60 * burn
    reserve_fuel = reserve_min / 60 * burn
    total_fuel = trip_fuel + reserve_fuel`, 'ICAO Annex 6: final reserve 30 นาที (turbine) / 45 นาที (piston) – ตรวจตามกฎของประเทศ/ผู้ดำเนินการ'),
  F('fuelfromdist', 'น้ำมัน', 'น้ำมันจากระยะทาง GS และอัตราสิ้นเปลือง', `
    # dist_nm: ระยะทาง (NM)
    # gs_kt: Ground speed (kt)
    # burn: อัตราสิ้นเปลือง (หน่วย/ชม.)
    time_h = dist_nm / gs_kt
    fuel = time_h * burn`),
  F('endurance', 'น้ำมัน', 'Endurance (เวลาบินได้)', `
    # fuel: น้ำมันที่ใช้ได้ (usable)
    # burn: อัตราสิ้นเปลือง (หน่วย/ชม.)
    endurance_h = fuel / burn
    endurance_min = endurance_h * 60`),
  F('fuelcost', 'น้ำมัน', 'ค่าน้ำมัน', `
    # fuel: ปริมาณน้ำมัน
    # price: ราคาต่อหน่วย
    cost = fuel * price`),
  F('wind', 'ลม', 'Wind triangle (WCA, TH, GS)', `
    # tc: True course (°)
    # tas: TAS (kt)
    # wd: ทิศลม (มาจาก, °T)
    # ws: ความเร็วลม (kt)
    wca = asind(ws * sind(wd - tc) / tas)
    th = norm360(tc + wca)
    gs = tas * cosd(wca) - ws * cosd(wd - tc)`),
  F('xwind', 'ลม', 'Headwind / Crosswind component', `
    # rwy_hdg: ทิศทางทางวิ่ง (°)
    # wd: ทิศลม (มาจาก, °)
    # ws: ความเร็วลม (kt)
    headwind = ws * cosd(wd - rwy_hdg)
    crosswind = ws * sind(wd - rwy_hdg)`, 'headwind ติดลบ = tailwind, crosswind บวก = ลมมาจากขวา'),
  F('pa', 'บรรยากาศ', 'Pressure altitude (QNH hPa)', `
    # elev_ft: ความสูงสนาม (ft)
    # qnh_hpa: QNH (hPa)
    pa_ft = elev_ft + (1013.25 - qnh_hpa) * 27`, 'ประมาณ 27 ft/hPa ใกล้ระดับน้ำทะเล (บางตำราใช้ 30 ft/hPa)'),
  F('pa_inhg', 'บรรยากาศ', 'Pressure altitude (altimeter inHg)', `
    # elev_ft: ความสูงสนาม (ft)
    # altim_inhg: Altimeter setting (inHg)
    pa_ft = elev_ft + (29.92 - altim_inhg) * 1000`),
  F('da', 'บรรยากาศ', 'Density altitude (approx)', `
    # pa_ft: Pressure altitude (ft)
    # oat_c: OAT (°C)
    isa_c = 15 - 1.98 * pa_ft / 1000
    da_ft = pa_ft + 120 * (oat_c - isa_c)`, 'สูตรประมาณ 120 ft ต่อ 1°C ที่ต่างจาก ISA'),
  F('tas_rule', 'ความเร็ว', 'TAS จาก IAS (กฎ 2% ต่อ 1000 ft)', `
    # ias_kt: IAS/CAS (kt)
    # alt_ft: ความสูง (ft)
    tas_kt = ias_kt * (1 + 0.02 * alt_ft / 1000)`),
  F('tas_isa', 'ความเร็ว', 'TAS จาก CAS + PA + OAT (ละเอียดกว่า)', `
    # cas_kt: CAS (kt)
    # pa_ft: Pressure altitude (ft)
    # oat_c: OAT (°C)
    delta = (1 - 6.8755856e-6 * pa_ft) ^ 5.2558797
    sigma = delta * 288.15 / (oat_c + 273.15)
    tas_kt = cas_kt / sqrt(sigma)`, 'ไม่คิด compressibility เหมาะกับเครื่องบินเล็กความเร็วต่ำ'),
  F('desc31', 'ไต่/ร่อน', 'ระยะ descent กฎ 3:1', `
    # alt_now: ความสูงปัจจุบัน (ft)
    # alt_target: ความสูงเป้าหมาย (ft)
    desc_nm = (alt_now - alt_target) / 1000 * 3`),
  F('tod', 'ไต่/ร่อน', 'Top of descent จาก ROD และ GS', `
    # alt_now: ความสูงปัจจุบัน (ft)
    # alt_target: ความสูงเป้าหมาย (ft)
    # rod_fpm: อัตราร่อน (ft/min)
    # gs_kt: Ground speed (kt)
    time_min = (alt_now - alt_target) / rod_fpm
    tod_nm = gs_kt * time_min / 60`),
  F('rod', 'ไต่/ร่อน', 'ROD สำหรับมุมร่อน (เช่น 3°)', `
    # gs_kt: Ground speed (kt)
    # angle_deg: มุมร่อน (°)
    rod_fpm = gs_kt * 101.27 * tand(angle_deg)`, 'ประมาณ GS × 5 สำหรับ 3°'),
  F('climb', 'ไต่/ร่อน', 'เวลา/ระยะทาง/น้ำมัน ในการไต่', `
    # alt_from: ความสูงเริ่ม (ft)
    # alt_to: ความสูงเป้าหมาย (ft)
    # roc_fpm: อัตราไต่ (ft/min)
    # gs_kt: GS ขณะไต่ (kt)
    # burn: อัตราสิ้นเปลืองขณะไต่ (หน่วย/ชม.)
    time_min = (alt_to - alt_from) / roc_fpm
    dist_nm = gs_kt * time_min / 60
    fuel = burn * time_min / 60`),
  F('bank', 'อื่นๆ', 'มุมเอียงสำหรับ Rate one turn (ประมาณ)', `
    # tas_kt: TAS (kt)
    bank_deg = tas_kt / 10 + 7`),
  F('1in60', 'อื่นๆ', 'กฎ 1 in 60 (track error)', `
    # off_nm: ระยะออกนอกเส้นทาง (NM)
    # dist_flown: ระยะที่บินมาแล้ว (NM)
    # dist_to_go: ระยะที่เหลือ (NM)
    track_error = off_nm / dist_flown * 60
    closing_angle = off_nm / dist_to_go * 60
    correction = track_error + closing_angle`),
  F('pnr', 'อื่นๆ', 'PNR / ETP (Point of no return / Equal time point)', `
    # dist_nm: ระยะทางทั้งหมด (NM)
    # endurance_h: Endurance ที่ใช้ได้ (ชม.)
    # gs_out: GS ขาไป (kt)
    # gs_home: GS ขากลับ (kt)
    etp_nm = dist_nm * gs_home / (gs_out + gs_home)
    pnr_time_h = endurance_h * gs_home / (gs_out + gs_home)
    pnr_nm = pnr_time_h * gs_out`),
  F('kg2lb', 'แปลงหน่วย', 'kg → lb', `lb = kg * 2.20462`),
  F('lb2kg', 'แปลงหน่วย', 'lb → kg', `kg = lb / 2.20462`),
  F('l2usg', 'แปลงหน่วย', 'Litre → US gal', `usg = litre / 3.78541`),
  F('usg2l', 'แปลงหน่วย', 'US gal → Litre', `litre = usg * 3.78541`),
  F('avgas_usg', 'แปลงหน่วย', 'AvGas US gal → lb / kg', `
    # usg: AvGas (US gal)
    lb = usg * 6.0
    kg = lb / 2.20462`, 'ความหนาแน่น AvGas ~6.0 lb/USG (0.72 kg/L) แปรผันตามอุณหภูมิ'),
  F('avgas_l', 'แปลงหน่วย', 'AvGas Litre → kg / lb', `
    # litre: AvGas (L)
    kg = litre * 0.72
    lb = kg * 2.20462`),
  F('jet_l', 'แปลงหน่วย', 'Jet A-1 Litre → kg / lb', `
    # litre: Jet A-1 (L)
    # density: ความหนาแน่น kg/L (ทั่วไป 0.80)
    kg = litre * density
    lb = kg * 2.20462`),
  F('nm2km', 'แปลงหน่วย', 'NM → km / SM', `
    km = nm * 1.852
    sm = nm * 1.15078`),
  F('km2nm', 'แปลงหน่วย', 'km → NM', `nm = km / 1.852`),
  F('ft2m', 'แปลงหน่วย', 'ft → m', `m = ft * 0.3048`),
  F('m2ft', 'แปลงหน่วย', 'm → ft', `ft = m / 0.3048`),
  F('c2f', 'แปลงหน่วย', '°C → °F', `f = c * 9 / 5 + 32`),
  F('f2c', 'แปลงหน่วย', '°F → °C', `c = (f - 32) * 5 / 9`),
  F('hpa2inhg', 'แปลงหน่วย', 'hPa → inHg', `inhg = hpa * 0.0295300`),
  F('inhg2hpa', 'แปลงหน่วย', 'inHg → hPa', `hpa = inhg / 0.0295300`),
  F('kt2kmh', 'แปลงหน่วย', 'kt → km/h / mph', `
    kmh = kt * 1.852
    mph = kt * 1.15078`),
];
