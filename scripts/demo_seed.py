"""Seed a "Demo Company" tenant: signup -> setup_company -> project -> BOQ activities + materials."""
import json
import os
import urllib.request

URL = "https://smhckogpgkdppdvranqh.supabase.co"
KEY = open(os.path.join(os.path.dirname(__file__), "..", ".env")).read().split("VITE_SUPABASE_ANON_KEY=")[1].splitlines()[0].strip()

EMAIL = "demo@infraflow.app"
PASSWORD = "Demo1234!"
COMPANY = "Demo Company"
PROJECT_CODE = "PRJ-DEMO"
PROJECT_NAME = "Demo FTTx Project"


def req(method, path, body=None, token=None, extra=None):
    h = {"apikey": KEY, "Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    if extra:
        h.update(extra)
    r = urllib.request.Request(
        URL + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=h,
        method=method,
    )
    try:
        with urllib.request.urlopen(r) as resp:
            txt = resp.read().decode()
            return resp.status, json.loads(txt) if txt else None
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


# --- work items: (code, category, description, uom, unit_price) ----------------
SURV = "Survey, Design & As Built"
WORK_ITEMS = [
    ("1001", SURV, "Site Survey, Network Survey & HLD per building", "EA", 15.00),
    ("1002", SURV, "Civil LLD per Building including in GIS format", "EA", 7.00),
    ("1003", SURV, "Fiber LLD per Building including in GIS format", "EA", 5.00),
    ("1004", SURV, "Civil LLD of OSP route per meter", "M", 2.00),
    ("1005", SURV, "Fiber LLD of OSP route per meter", "M", 1.00),
    ("1006", SURV, "Civil As Built per building including", "EA", 3.00),
    ("1007", SURV, "Fiber As Built per building including", "EA", 5.00),
    ("1008", SURV, "Civil As Built of OSP route per meter", "M", 1.00),
    ("1009", SURV, "Fiber As Built of OSP route per meter", "M", 2.00),
    ("1500TP", "Test Pit", "Construction and installation of a Test Pit for OSP infrastructure works", "EA", 2000.00),
    ("2001", "Trench", "Trench, (WxD) (200mm x 600 mm) including lean mix concerte backfill with detectable warning tape", "M", 73.00),
    ("2002", "Trench", "Trench, (WxD) (100 - 150mm x 600 mm) including lean mix concerte backfill with detectable warning tape", "M", 68.00),
    ("2003", "Trench", "Trench, (WxD) (100 - 150mm x 400 mm) including lean mix concerte backfill with detectable warning tape", "M", 60.00),
    ("2004", "Trench", "Trench, (WxD) (50 - 100 mm x 400mm) including lean mix concrete backfill with detectable warning tape", "M", 55.00),
    ("2005", "Trench", "Trench, (WxD) (50 - 100 mm x 500mm) including lean mix concrete backfill with detectable warning tape", "M", 62.00),
    ("2006", "Trench", "Trench, (WxD) (50 - 100 mm x 600mm) including lean mix concrete backfill with detectable warning tape", "M", 65.00),
    ("2007", "Trench", "Trench, (WxD) (30- 50mm x 300mm) including lean mix concrete backfill with detectable warning tape", "M", 42.00),
    ("2008", "Trench", "Trench, (WxD) (30- 50mm x 400mm) including lean mix concrete backfill with detectable warning tape", "M", 46.00),
    ("2009", "Trench", "Trench, (WxD) (30- 50mm x 500mm) including lean mix concrete backfill with detectable warning tape", "M", 50.00),
    ("2010", "Trench", "Trench, (WxD) (30- 50mm x 600mm) including lean mix concrete backfill with detectable warning tape", "M", 54.00),
    ("2011", "Trench", "Trench, (WxD) (50-100mmx400mm) including lean mix concrete backfill with detectable warning tape and bitumen emolsion on asphalt level", "M", 65.00),
    ("2012", "Trench", "Trench, (WxD) (50-100mmx500mm) including lean mix concrete backfill with detectable warning tape and bitumen emolsion on asphalt level", "M", 66.30),
    ("2013", "Trench", "Trench, (WxD) (50-100mmx600mm) including lean mix concrete backfill with detectable warning tape and bitumen emolsion on asphalt level", "M", 67.50),
    ("2014", "Trench", "Trench, (WxD) (30-50mmx300mm) including lean mix concrete backfill with detectable warning tape and bitumen emolsion on asphalt level", "M", 52.00),
    ("2015", "Trench", "Trench, (WxD) (30-50mmx400mm) including lean mix concrete backfill with detectable warning tape and bitumen emolsion on asphalt level", "M", 56.00),
    ("2016", "Trench", "Trench, (WxD) (30-50mmx500mm) including lean mix concrete backfill with detectable warning tape and bitumen emolsion on asphalt level", "M", 60.00),
    ("2017", "Trench", "Trench, (WxD) (30-50mmx600mm) including lean mix concrete backfill with detectable warning tape and bitumen emolsion on asphalt level", "M", 64.00),
    ("3001", "Duct", "Supply 1x 50/40.8mm HDPE PE100 PN16 duct with 6mm nylon rope including transportating to site", "M", 4.40),
    ("3002", "Duct", "Supply 1x 20/16.2mm HDPE PE100 PN10 duct with 4mm nylon rope including transportating to site", "M", 1.30),
    ("3003", "Duct", "Supply 1x 12/8mm HDPE PE100 PN10 mutiple ducts including transportation to site", "M", 1.00),
    ("3004", "Duct", "Supply 1x 2way 12/8mm HDPE PE100 PN10 mutiple ducts including transportation to site", "M", 1.80),
    ("3005", "Duct", "Supply 1x 7way 20/16mm HDPE PE100 PN16 mutiple ducts including transportation to site", "M", 8.30),
    ("3006", "Duct", "Supply 1x 4way flat 20/16mm HDPE PE100 PN16 duct bundle including transportation to site", "M", 4.80),
    ("3007", "Duct", "Supply 1x 4way 20/16mm HDPE PE100 PN16 duct bundle including transportation to site", "M", 4.50),
    ("3008", "Duct", "Supply 1x 4way 25/20mm HDPE PE100 PN16 duct bundle including transportation to site", "M", 6.60),
    ("3009", "Duct", "Supply 1x 2way 25/20mm HDPE PE100 PN16 duct bundle including transportation to site", "M", 4.00),
    ("3010", "Duct", "Supply 1x16way 20/16mm HDPE PE100 PN16 duct bundle including transprtation to site", "M", 20.00),
    ("3011", "Duct", "Supply 1x12way 12/8mm HDLP PE100 PN16 duct bundle incudling transporation to site", "M", 10.00),
    ("3012", "Duct", "Supply and installation of 2xway 25/20mm HDPE PE100 PN16 duct bundle by mole plough", "M", 23.00),
    ("3013", "Duct", "Supply and installation of 4xway 25/20mm HDPE PE100 PN16 duct bundle by mole plough", "M", 31.00),
    ("3014", "Duct", "Supply and installation of 7xway 20/16mm HDPE PE100 PN16 duct bundle by mole plough", "M", 35.00),
    ("3015", "Duct", "Install HDPE duct bundle in open trench with spacer and end caps", "M", 2.50),
    ("40003D", "Civil", "DIRECTIONAL DRILL-300mm HDPE", "M", 1166.00),
    ("4001", "Civil", "Supply & Installation of Galvanized U-guard 1.5 height (60 mm OD) with minimum wall thickness of 2mm and 60 micron of galvanising and clamps with marking plate for codification.", "EA", 57.00),
    ("4002", "Civil", "Supply & Installation of 2m Galvanized Steel Pipe (50 mm OD) with minimum wall thickness of 4mm and 60 micron of galvanizing and clamps with PVC coated galvanized conduit endpoint and Marking plate with Dawiyat codification", "EA", 119.00),
    ("4003", "Civil", "Supply & Installation of 4m Galvanized Steel Pipe (50 mm OD) with minimum wall thickness of 4mm and 60 micron of galvanizing and clamps with PVC coated galvanized conduit endpoint and Marking plate with Dawiyat codification", "EA", 187.00),
    ("4003D", "Civil", "DIRECTIONAL DRILL-300mm HDPE", "M", 1166.00),
    ("4004", "Civil", "Tile Breaking & Reinstatement", "M2", 65.00),
    ("4005", "Civil", "Milling and Paving for advanced streets", "M2", 65.00),
    ("4006", "Civil", "Milling and Paving for standard streets", "M2", 44.00),
    ("4006_", "Civil", "Milling and Paving for standard streets", "EA", 7.00),
    ("4007", "Civil", "Milling and Paving for standard streets - width 150mm", "M", 25.00),
    ("4008", "Civil", "Milling and Paving for standard streets - width 200mm", "M", 26.00),
    ("4009", "Civil", "BREAKING UP BRICK WALLS", "M3", 27.00),
    ("4010", "Civil", "BREAKING UP CONCRETE WALLS", "M3", 81.00),
    ("4011", "Civil", "SUPPLY & INSTALL MIN-MANDHOLE, (LxWxH) (155 cm x 155 cm x 199 cm)", "EA", 5520.00),
    ("4012", "Civil", "SUPPLY & INSTALL HANDHOLE, 1 COVER (LxWxH) (60 cm x 60 cm x 80 cm)", "EA", 2277.00),
    ("4013", "Civil", "SUPPLY & INSTALL HANDHOLE, 2 COVER (LxWxH) (155 cm x 100 cm x 95 cm)", "EA", 3552.00),
    ("4013_e", "Civil", "Supply and install new handhole frame and cover, including removal of the existing cover and asphalt reinstatement around the frame.", "EA", 4000.00),
    ("4014", "Civil", "Supply & install precast base of FDT ( Fiber distribution Terminal) (any size)/Each.", "EA", 1820.00),
    ("4015", "Civil", "Supply & installation of 150 mm diameter protection post.", "EA", 190.00),
    ("4016", "Civil", "Pock out termination of ducts, 2m height u-guard and marking plate with codification including backfilling, milling & paving and tile re-instatement up to 5 meters from drop line", "EA", 190.00),
    ("5001", "Pole", "Supply & Installation of Steel Pole Type A8.5", "EA", 1500.00),
    ("5002", "Pole", "Supply & Installation of Steel Pole Type B8.5", "EA", 1689.00),
    ("5003", "Pole", "Supply & Installation of Steel Pole Type A10", "EA", 1632.00),
    ("5004", "Pole", "Supply & Installation of Steel Pole Type B10", "EA", 1870.00),
    ("5005", "Pole", "Supply & Installation of Steel Pole Type A13", "EA", 2666.00),
    ("6001", "ODN", "Supply & Installation of ETIS rack (2200x600x300) (HxWxD)", "EA", 4970.00),
    ("6002", "ODN", "Supply & Installation of ETIS rack with cable management (2200x900x300) (HxWxD)", "EA", 7928.00),
    ("6003", "ODN", "Supply & Installation of ETIS rack with cable management (2200x1050x300) (HxWxD)", "EA", 8951.00),
    ("6004", "ODN", "Supply & Installation of 48 ports Optical Distribution Frame (ODF)", "EA", 3126.00),
    ("6005", "ODN", "Supply & Installation of 144 ports Optical Distribution Frame (ODF)", "EA", 6483.00),
    ("6006", "ODN", "Supply & Installation of 288 ports Optical Distribution Frame (ODF)", "EA", 14480.00),
    ("6007", "ODN", "Supply & install Optical Distribution Box (ODB) (4 ports without splitter)", "EA", 302.00),
    ("6008", "ODN", "Supply & install Optical Distribution Box (ODB) (12 ports without splitter)", "EA", 386.00),
    ("6009", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (4 ports with 1:4 Splitter)", "EA", 350.00),
    ("6010", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (12 ports with 2x1:4 Splitter)", "EA", 483.00),
    ("6011", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (12 ports with 1:8 Splitter)", "EA", 459.00),
    ("6012", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (20 ports with 4x1:4 Splitter)", "EA", 909.00),
    ("6013", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (20 ports with 2x1:8 Splitter)", "EA", 923.00),
    ("6014", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (20 ports with 1:16 Splitter)", "EA", 931.00),
    ("6015", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (36 ports with 4x2:8 Splitter)", "EA", 1408.00),
    ("6016", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (36 ports with 2x2:16 Splitter)", "EA", 1430.00),
    ("6017", "ODN", "Supply & Installation of Optical Distribution Box (ODB) (36 ports with 2:32 Splitter)", "EA", 1428.00),
    ("6018", "ODN", "Supply & Installation of 576 Ports FDT", "EA", 8226.00),
    ("6019", "ODN", "Supply & Installation of 144, 24 FAT Closure", "EA", 2712.00),
    ("6020", "ODN", "Supply & Installation of 48 Fiber Aerial Joint Closure (JCL) pole mounted.", "EA", 1677.00),
    ("6021", "ODN", "Supply & Installation of 144 Fiber Aerial Joint Closure (JCL) pole mounted.", "EA", 2055.00),
    ("6022", "ODN", "Supply & Installation of 144 Fiber Closure", "EA", 2200.00),
    ("6023", "ODN", "Supply & installation of 288 Fiber Closure", "EA", 3505.00),
    ("6024", "ODN", "Supply & Installation of one 2:2 Splitter in FDT/FAT", "EA", 136.00),
    ("6025", "ODN", "Supply & Installation of one 2:4 Splitter in FDT/FAT", "EA", 154.00),
    ("6026", "ODN", "Supply & Installation of one 2:8 Splitter in FDT/FAT", "EA", 223.00),
    ("6027", "ODN", "Supply & Installation of one 2:16 Splitter in FDT/FAT", "EA", 280.00),
    ("6028", "ODN", "Supply & Installation of one 2:32 Splitter in FDT/FAT", "EA", 568.00),
    ("6029", "ODN", "Supply & Installation of one 1:2 Splitter in FDT/FAT", "EA", 226.00),
    ("6030", "ODN", "Supply & Installation of one 1:4 Splitter in FDT/FAT", "EA", 142.00),
    ("6031", "ODN", "Supply & Installation of one 1:8 Splitter in FDT/FAT", "EA", 200.00),
    ("6032", "ODN", "Supply & Installation of one 1:16 Splitter in FDT/FAT", "EA", 257.00),
    ("6033", "ODN", "Supply & Installation of one 1:32 Splitter in FDT/FAT", "EA", 545.00),
    ("6034", "ODN", "Supply & Install indoor wall mounted FAT - 12F splicing and 144 ports", "EA", 6523.00),
    ("6035", "ODN", "Supply & Install indoor wall mounted FAT -12F splicing and 288 ports", "EA", 8684.00),
    ("6036", "ODN", "Supply & Installation of Primary FAT Closure (splice in , precon out, w/o splitter)", "EA", 1036.00),
    ("6037", "ODN", "Supply & Installation of precon End Secondary FAT (1 fiber in - SC/APC, I fiber out - SC/APC, 4x1 fiber precon drop out, 1:4 splitter)", "EA", 551.00),
    ("6038", "ODN", "Supply & Installation of precon End Secondary FAT (1 fiber in - SC/APC,1 fiber out - SC/APC out, 8x1 fiber out - SC/APC, 1:8 splitter)", "EA", 588.00),
    ("6039", "ODN", "Supply & Installation of precon Secondary FAT (1 fiber in - SC/APC, 1 fiber out - SC/APC, 4x1 fiber drop out - SC/APC, 1:5 uneven splitter)", "EA", 673.00),
    ("6040", "ODN", "Supply & Installation of precon Secondary FAT (1 fiber in - SC/APC, 1 fiber out - SC/APC, 8x1 fiber drop out - SC/APC, 1:9 uneven splitter)", "EA", 878.00),
    ("7001", "FOC", "Supply & Installation of Fiber Optic Cable, SM,(Central tube-Duct), 12 Fiber", "M", 4.70),
    ("7002", "FOC", "Supply & Installation of Fiber Optic Cable, SM,(Stndard Duct),144 Fiber.", "M", 13.40),
    ("7003", "FOC", "Supply & Installation of Fiber Optic Cable, SM,(Standard Duct),288 Fiber", "M", 23.00),
    ("7004", "FOC", "Supply & Installation of Fiber Optic Cable, SM,(Micro-Central tube-Duct), 12 Fiber", "M", 4.75),
    ("7005", "FOC", "Supply & Installation of Fiber Optic Cable, SM,(Micro Duct),144 Fiber", "M", 11.60),
    ("7006", "FOC", "Supply & Installation of Fiber Optic Cable, SM,(Micro Duct),288 Fiber", "M", 19.00),
    ("7007", "FOC", "Supply & Installation of Fiber Optic Cable, SM,(Indoor),144 Fiber", "M", 19.30),
    ("7008", "FOC", "Supply & Installation of Aerial Fiber Optic Cable, SM, G.657, 1 Fiber", "M", 5.50),
    ("7009", "FOC", "Supply & Installation of Aerial Fiber Optic Cable, SM, G.657, 2 Fiber", "M", 5.65),
    ("7010", "FOC", "Supply & Installation of Aerial Fiber Optic Cable, SM, G.657, 4 Fiber", "M", 5.65),
    ("7011", "FOC", "Supply & Installation of ADSS Fiber Optic Cable, SM, G.657, 12 Fiber", "M", 6.30),
    ("7012", "FOC", "Supply & Installation of ADSS Fiber Optic Cable, SM,G.657, 24 Fiber", "M", 7.90),
    ("7013", "FOC", "Supply & Installation of ADSS Fiber Optic Cable, SM,G.657, 48 Fiber", "M", 9.10),
    ("7014", "FOC", "Supply & Installation of ADSS Fiber Optic Cable, SM,G.657, 144 Fiber", "M", 17.20),
    ("8001", "Services", "Splice Individual Fiber at ODF", "EA", 24.00),
    ("8002", "Services", "Splice Individual Fiber at Splice Closure/FAT/ODB", "EA", 24.00),
    ("8003", "Services", "Mobilization to site for BOQ cost < 500 SAR", "EA", 500.00),
    ("8004", "Services", "OTDR Testing per fiber", "EA", 12.00),
    ("Int_1", "", "Hand Hole cover installation", "EA", 4500.00),
    ("Supp_1", "Supply", "Supply Material to Dawayat project", "EA", 921500.00),
]

# --- materials: (item_number, short_desc, long_desc, uom, category, unit_cost) -
MATERIALS = [
    ("1000001", "Concret", "Concret", "EA", "", 188.60),
    ("1000002", "Transportation", "Transportation", "EA", "", 285.60),
    ("1000003", "Asphalt", "Asphalt", "EA", "", 190.00),
    ("10001", "Trench", "Asphalt with Bitumen Emulsion (50mm Thick) for Advance Street (3m Width)", "M", "Civil", None),
    ("10002", "Trench", "Asphalt with Bitumen Emulsion (50mm Thick) for Standard Street (1m Width)", "M", "Civil", None),
    ("10002A", "Trench", "Lean Mix Concrete (200mm Thick)", "CU. M", "Civil", None),
    ("10003", "Trench", "Backfill (20mm Sand)", "CU. M", "Civil", None),
    ("10004", "Trench", "Warning Tape FOC, Detectable, DAWIYAT, 300mtrs/roll, Orange", "M", "Civil", 0.33),
    ("11910005", "Trench", "CORRUGATED FLEXIBLE FIRE-RETARDANT CONDUIT ORANGE DIA 25MM", "M", "Civil", None),
    ("20001", "Main Duct", "1x 50/40.8mm HDPE PE100 PN16 duct with 6mm nylon rope", "M", "Civil", None),
    ("20002", "Sub Duct", "1x 20/16.2mm HDPE PE100 PN10 duct with 4mm nylon rope", "M", "Civil", None),
    ("20003", "Sub Duct", "1x 12/8mm HDPE PE100 PN10 mutiple ducts", "M", "Civil", None),
    ("20004", "Sub Duct", "1x 2way 12/8mm HDPE PE100 PN10 mutiple ducts", "M", "Civil", 1.30),
    ("20004-C", "", "Coupler, 12/8 mm, PN10 rated, anti-slip, and leak-proof", "EA", "", None),
    ("20005", "Main Duct", "1x 7way 20/16mm HDPE PE100 PN16 mutiple ducts", "M", "Civil", None),
    ("20006", "Main Duct", "1x 4way flat 20/16mm HDPE PE100 PN16 duct bundle", "M", "Civil", 4.75),
    ("20007", "Main Duct", "1x 4way 20/16mm HDPE PE100 PN16 duct bundle", "M", "Civil", None),
    ("20008", "Main Duct", "1x 4way 25/20mm HDPE PE100 PN16 duct bundle", "M", "Civil", None),
    ("20009", "Sub Duct", "1x 2way 25/20mm HDPE PE100 PN16 duct bundle", "M", "Civil", None),
    ("20010", "Main Duct", "1x16way 20/16mm HDPE PE100 PN16 duct bundle", "M", "Civil", None),
    ("20011", "Main Duct", "1x12way 12/8mm HDLP PE100 PN16 duct bundle", "M", "Civil", None),
    ("20012", "Main Duct", "2xway 25/20mm HDPE PE100 PN16 duct bundle", "M", "Civil", None),
    ("20013", "Main Duct", "4xway 25/20mm HDPE PE100 PN16 duct bundle", "M", "Civil", None),
    ("20014", "Main Duct", "7xway 20/16mm HDPE PE100 PN16 duct bundle", "M", "Civil", None),
    ("20015", "Main Duct", "HDPE duct bundle with spacer and end caps", "M", "Civil", None),
    ("20016", "Spacer", "Spacer 50mm (DAWIYAT)", "EA", "Civil", None),
    ("20017", "Spacer", "Spacer 20mm (DAWIYAT)", "EA", "Civil", None),
    ("20018", "Spacer", "Spacer 12mm (DAWIYAT)", "EA", "Civil", None),
    ("20019", "Spacer", "1x 2 Way Spacer 12mm (DAWIYAT) (Cable Tie 280x7.6mm(100pcs/Pkt)", "EA", "Civil", 0.54),
    ("20019-T", "Spacer", "Cable Tie 280 x 7.6mm (100Pcs/Pkt)", "EA", "Civil", 0.54),
    ("20020", "Spacer", "1x 7 Way Spacer 20mm (DAWIYAT)", "EA", "Civil", None),
    ("20021", "Spacer", "1x 4 Way flat Spacer 20mm (DAWIYAT)(Cable Tie 530x7.6mm(100pcs/Pkt)", "EA", "Civil", 0.90),
    ("20021-T", "Spacer", "Cable Tie 530 x 7.6mm (100Pcs/Pkt)", "EA", "Civil", 0.89),
    ("20022", "Spacer", "1x 4 Way Spacer 20mm (DAWIYAT)", "EA", "Civil", None),
    ("20023", "Spacer", "1x 4 Way Spacer 25mm (DAWIYAT)", "EA", "Civil", None),
    ("20024", "Spacer", "1x 2 Way Spacer 25mm (DAWIYAT)", "EA", "Civil", None),
    ("20025", "Spacer", "1x 16 Way Spacer 20mm (DAWIYAT)", "EA", "Civil", None),
    ("20026", "Spacer", "1x 12 Way Spacer 12mm (DAWIYAT)", "EA", "Civil", None),
    ("20027", "Spacer", "2 Way Spacer 25mm (DAWIYAT)", "EA", "Civil", None),
    ("20028", "Spacer", "4 Way Spacer 25mm (DAWIYAT)", "EA", "Civil", None),
    ("20029", "Spacer", "7 Way Spacer 20mm (DAWIYAT)", "EA", "Civil", None),
    ("20030", "End Cap", "End Cap 50mm, Rubber with Ring", "EA", "Civil", None),
    ("20031", "End Cap", "End Cap 25mm, Rubber with Ring", "EA", "Civil", None),
    ("20032", "End Cap", "End Cap 20mm, Rubber with Ring", "EA", "Civil", 9.00),
    ("20033", "End Cap", "End Cap 12mm, Rubber with Ring", "EA", "Civil", 5.40),
    ("30001", "U-Guard", "Galvanized U-guard 1.5 height (60 mm OD) with minimum wall thickness of 2mm and 60 micron of galvanising and 2-clamps", "EA", "Civil", None),
    ("30002", "U-Guard", "2m Galvanized Steel Pipe (50 mm OD) with minimum wall thickness of 4mm and 60 micron of galvanizing and 2 clamps with PVC coated galvanized conduit endpoint", "EA", "Civil", 22.50),
    ("30003", "U-Guard", "4m Galvanized Steel Pipe (50 mm OD) with minimum wall thickness of 4mm and 60 micron of galvanizing and 2- clamps with PVC coated galvanized conduit endpoint", "EA", "Civil", 195.75),
    ("30004", "Marking Plate", "Marking plate with Dawiyat codification", "EA", "Civil", 13.50),
    ("30005", "Manhole", "Mini-Manhole, (LxWxH) (155 cm x 155 cm x 199 cm)", "EA", "Civil", 3400.00),
    ("30006", "Handhole", "Handhole, 1 Cover (LxWxH) (60 cm x 60 cm x 80 cm)", "EA", "Civil", 1450.00),
    ("30007", "Handhole", "Handhole, 2 Cover (LxWxH) (155 cm x 100 cm x 95 cm)", "EA", "Civil", 2850.00),
    ("30007-1", "HH Frame with cover", "30007-1-Handhole, Hinge type, 2 Cover", "EA", "Civil", 1900.00),
    ("30008", "FDT Base", "FDT (Fiber distribution Terminal) precast base (any size)", "EA", "Fiber", None),
    ("30009", "Protection Post", "150 mm diameter protection post.", "EA", "Civil", None),
    ("30010", "Marking Post", "Marking Post GI, 1 mtr, 60.3mm dia. (DAWIYAT)", "EA", "Civil", None),
    ("40001", "Pole", "Steel Pole Type A8.5", "EA", "Civil", None),
    ("40002", "Pole", "Steel Pole Type B8.5", "EA", "Civil", None),
    ("40003", "Pole", "Steel Pole Type A10", "EA", "Civil", None),
    ("40004", "Pole", "Steel Pole Type B10", "EA", "Civil", None),
    ("40005", "Pole", "Steel Pole Type A13", "EA", "Civil", None),
    ("4011-1", "Trench", "Mini-Manhole COVER ONLY, for Manhole Size (LxWxH) (155 cm x 155 cm x 199 cm)", "EA", "", 900.00),
    ("50001", "ODN", "ETIS rack (2200x600x300) (HxWxD)", "EA", "Fiber", None),
    ("50002", "ODN", "ETIS rack with cable management (2200x900x300) (HxWxD)", "EA", "Fiber", 4600.00),
    ("50003", "ODN", "ETIS rack with cable management (2200x1050x300) (HxWxD)", "EA", "Fiber", 5800.00),
    ("50004", "ODN", "48 ports Optical Distribution Frame (ODF)", "EA", "Fiber", None),
    ("50005", "ODN", "144 ports Optical Distribution Frame (ODF)", "EA", "Fiber", 4500.00),
    ("50006", "ODN", "288 ports Optical Distribution Frame (ODF)", "EA", "Fiber", 6300.00),
    ("50007", "ODN", "Optical Distribution Box (ODB) (4 ports without splitter)", "EA", "Fiber", None),
    ("50008", "ODN", "Optical Distribution Box (ODB) (12 ports without splitter)", "EA", "Fiber", None),
    ("50009", "ODN", "Optical Distribution Box (ODB) (4 ports with 1:4 Splitter)", "EA", "Fiber", 209.00),
    ("50009-1", "ODN", "Optical Distribution Box (ODB) (8 ports with 2x1:4 Splitter)", "EA", "Fiber", 350.00),
    ("50010", "ODN", "Optical Distribution Box (ODB) (12 ports with 2x1:4 Splitter)", "EA", "Fiber", 333.00),
    ("50011", "ODN", "Optical Distribution Box (ODB) (12 ports with 1:8 Splitter)", "EA", "Fiber", 350.00),
    ("50011-1", "ODN", "Optical Distribution Box (ODB) (16 ports with 1:16 Splitter)", "EA", "Fiber", 800.00),
    ("50012", "ODN", "Optical Distribution Box (ODB) (20 ports with 4x1:4 Splitter)", "EA", "Fiber", None),
    ("50013", "ODN", "Optical Distribution Box (ODB) (20 ports with 2x1:8 Splitter)", "EA", "Fiber", None),
    ("50013-1", "ODN", "Optical Distribution Box (ODB) (32 ports with 2x1:16 Splitter)", "EA", "Fiber", 1070.00),
    ("50014", "ODN", "Optical Distribution Box (ODB) (20 ports with 1:16 Splitter)", "EA", "Fiber", 763.30),
    ("50015", "ODN", "Optical Distribution Box (ODB) (36 ports with 4x2:8 Splitter)", "EA", "Fiber", None),
    ("50016", "ODN", "Optical Distribution Box (ODB) (36 ports with 2x2:16 Splitter)", "EA", "Fiber", 1061.70),
    ("50017", "ODN", "Optical Distribution Box (ODB) (36 ports with 2:32 Splitter)", "EA", "Fiber", 1070.00),
    ("50018", "ODN", "576 Ports FDT", "EA", "Fiber", None),
    ("50019", "ODN", "144, 24 FAT Closure", "EA", "Fiber", 2739.40),
    ("50019-1", "ODN", "144, FAT TRAY", "EA", "Fiber", 55.20),
    ("50019-2", "ODN", "SCM splice tray-Splitter SE bk", "EA", "Fiber", 68.00),
    ("50019-3", "ODN", "SYNO D25 Entry Kit 8x5-6mm", "EA", "Fiber", 240.00),
    ("50019-4", "ODN", "SYNO D25 Entry Kit 2x7-14mm", "EA", "Fiber", 130.00),
    ("50019-4A", "FOC", "50019-4-SYNO D25 Entry Kit 2x7-14mm", "EA", "Fiber", 130.00),
    ("50019-5", "FOC", "12 Fiber Cable Entry Holder (Drop Inlet Closing Piller)", "EACH", "Fiber", 10.00),
    ("50019-6", "FOC", "12 Fiber Cable Holding Clamp (Cable Holder SS for FAT)", "EACH", "Fiber", 30.00),
    ("50019-7", "FOC", "144 Fiber Cable Entry Holder (Cable Rubber for Uncut Cable Entry)", "EACH", "Fiber", 50.00),
    ("50019-8", "FOC", "144 Fiber Cable Holding Clamp (FRP Holder SS Clamp)", "EACH", "Fiber", 22.00),
    ("50020", "ODN", "48 Fiber Aerial Joint Closure (JCL) pole mounted.", "EA", "Fiber", None),
    ("50021", "ODN", "144 Fiber Aerial Joint Closure (JCL) pole mounted.", "EA", "Fiber", None),
    ("50022", "ODN", "144 Fiber Closure", "EA", "Fiber", 1080.00),
    ("50023", "ODN", "288 Fiber Closure", "EA", "Fiber", 1480.40),
    ("50024", "ODN", "1 - 2:2 Splitter in FDT/FAT", "EA", "Fiber", None),
    ("50025", "ODN", "1 - 2:4 Splitter in FDT/FAT", "EA", "Fiber", 86.30),
    ("50026", "ODN", "1 - 2:8 Splitter in FDT/FAT", "EA", "Fiber", None),
    ("50027", "ODN", "1 - 2:16 Splitter in FDT/FAT", "EA", "Fiber", 187.90),
    ("50028", "ODN", "1 - 2:32 Splitter in FDT/FAT", "EA", "Fiber", None),
    ("50029", "ODN", "1 - 1:2 Splitter in FDT/FAT", "EA", "Fiber", None),
    ("50030", "ODN", "1 - 1:4 Splitter in FDT/FAT", "EA", "Fiber", 80.00),
    ("50031", "ODN", "1 - 1:8 Splitter in FDT/FAT", "EA", "Fiber", None),
    ("50032", "ODN", "1 - 1:16 Splitter in FDT/FAT", "EA", "Fiber", None),
    ("50033", "ODN", "1 - 1:32 Splitter in FDT/FAT", "EA", "Fiber", None),
    ("50034", "ODN", "Indoor Wall mounted FAT - 12F splicing and 144 ports", "EA", "Fiber", None),
    ("50035", "ODN", "Indoor Wall mounted FAT -12F splicing and 288 ports", "EA", "Fiber", None),
    ("50036", "ODN", "Primary FAT Closure (splice in , precon out, w/o splitter)", "EA", "Fiber", None),
    ("50037", "ODN", "Precon End Secondary FAT (1 fiber in - SC/APC, I fiber out - SC/APC, 4x1 fiber precon drop out, 1:4 splitter)", "EA", "Fiber", None),
    ("50038", "ODN", "Precon End Secondary FAT (1 fiber in - SC/APC,1 fiber out - SC/APC out, 8x1 fiber out - SC/APC, 1:8 splitter)", "EA", "Fiber", None),
    ("50039", "ODN", "Precon Secondary FAT (1 fiber in - SC/APC, 1 fiber out - SC/APC, 4x1 fiber drop out - SC/APC, 1:5 uneven splitter)", "EA", "Fiber", None),
    ("50040", "ODN", "Precon Secondary FAT (1 fiber in - SC/APC, 1 fiber out - SC/APC, 8x1 fiber drop out - SC/APC, 1:9 uneven splitter)", "EA", "Fiber", None),
    ("50041", "ODN", "Splitter 1 x 4 Block less W/ O Conn SM G657A2 0.9MM BL/RD 1.2M", "EA", "Fiber", 75.00),
    ("50042", "ODN", "Splitter 2 x 4 Block less W/ O Conn SM G657A2 0.9MM BL/RD 1.2M", "EA", "Fiber", 90.00),
    ("555ST021025", "", "HP 953 XL MAGENTA CATRIDGE", "EA", "", None),
    ("555ST021026", "", "HP 953 XL CYAN CATRIDGE", "EA", "", None),
    ("555ST021027", "", "HP 953 XL YELLOW CATRIDGE", "EA", "", None),
    ("555ST021028", "", "HP 953 XL BLACK CATRIDGE", "EA", "", None),
    ("555ST021379", "EXECUTIVE CHAIR WITH WHEELS BLACK", "EXECUTIVE CHAIR WITH WHEELS BLACK", "PCS", "Civil", None),
    ("555ST021462", "HAAS TWIN TUB WASHING MACHINE 13KG", "HAAS TWIN TUB WASHING MACHINE 13KG", "EA", "Civil", None),
    ("555ST021509", "Office Table With Drawers", "Office Table With Drawers", "EA", "Civil", None),
    ("555ST021588", "Refrigerator - 15 cubic feet", "Refrigerator - 15 cubic feet", "EA", "Civil", None),
    ("555ST021998", "SNFN HH Cover 690 X 690 Code 332(A) HD", "SNFN HH Cover 690 X 690 Code 332(A) HD", "EA", "Civil", None),
    ("555ST021999", "SNFN HH Cover 680 X 680 Code 324(HD)", "SNFN HH Cover 680 X 680 Code 324(HD)", "EA", "Civil", None),
    ("555ST022319", "Flyer badge", "Implementation notification badge Dawiyat (Flyer)(Door Card)", "EA", "Civil", None),
    ("555ST022385", "PATCHCORD ,SM,LC/APC -LC/APC - 3M", "PATCHCORD ,SM,LC/APC -LC/APC - 3M", "PCS", "Civil", None),
    ("555st022452", "Material Delivery Expenses", "Material Delivery Expenses", "EA", "Civil", None),
    ("555ST022674", "SPLICING MACHINE FUJIKUA, 90S+", "SPLICING MACHINE FUJIKUA, 90S+", "EA", "Civil", None),
    ("555ST022725", "HANDHOLE COVER ONLY DUCTILE IRON DAWIYAT 69x69cm", "HANDHOLE COVER ONLY DUCTILE IRON DAWIYAT 69x69cm", "EA", "Civil", None),
    ("555ST022727", "MANHOLE COVER AND FRAME DUCTILE IRON DAWIYAT", "MANHOLE COVER AND FRAME DUCTILE IRON DAWIYAT", "EA", "Civil", None),
    ("555ST022779", "Handhole Cover With Frames, Dawiyat Ductile, 02 Covers (Hinge type) (148cm x 78c", "Handhole Cover With Frames, Dawiyat Ductile, 02 Covers (Hinge type) (148cm x 78cm)", "EA", "Civil", None),
    ("60001", "FOC Drop", "Fiber Optic Cable, SM,(Central tube-Duct), 12 Fiber", "M", "Fiber", 1.25),
    ("60002", "FOC Distribution", "Fiber Optic Cable, SM,(Stndard Duct),144 Fiber.", "M", "Fiber", None),
    ("60003", "FOC Feeder", "Fiber Optic Cable, SM,(Standard Duct),288 Fiber", "M", "Fiber", None),
    ("60004", "FOC Drop", "Fiber Optic Cable, SM,(Micro-Central tube-Duct), 12 Fiber", "M", "Fiber", 1.25),
    ("60005", "FOC Distribution", "Fiber Optic Cable, SM,(Micro Duct),144 Fiber", "M", "Fiber", 7.00),
    ("60006", "FOC Drop", "Fiber Optic Cable, SM,(Micro Duct),288 Fiber", "M", "Fiber", 13.00),
    ("60007", "FOC Distribution", "Fiber Optic Cable, SM,(Indoor),144 Fiber", "M", "Fiber", None),
    ("60008", "FOC", "Aerial Fiber Optic Cable, SM, G.657, 1 Fiber", "M", "Fiber", None),
    ("60009", "FOC", "Aerial Fiber Optic Cable, SM, G.657, 2 Fiber", "M", "Fiber", None),
    ("60010", "FOC", "Aerial Fiber Optic Cable, SM, G.657, 4 Fiber", "M", "Fiber", None),
    ("60011", "FOC", "ADSS Fiber Optic Cable, SM, G.657, 12 Fiber", "M", "Fiber", None),
    ("60012", "FOC", "ADSS Fiber Optic Cable, SM,G.657, 24 Fiber", "M", "Fiber", None),
    ("60013", "FOC", "ADSS Fiber Optic Cable, SM,G.657, 48 Fiber", "M", "Fiber", None),
    ("60014", "FOC", "ADSS Fiber Optic Cable, SM,G.657, 144 Fiber", "M", "Fiber", None),
    ("70001", "FOC", "FAT Closure QR code Sticker", "EA", "Fiber", None),
    ("70001-1", "FOC", "FAT Closure QR code Sticker (70001-1)", "EA", "", None),
    ("70002", "FOC", "Patch cord 10m", "EA", "Fiber", None),
    ("70003", "FOC", "Patch cord 5m", "EA", "Fiber", None),
    ("70004", "FOC", "Patch cord 5m - LC/APC - LC/UPC", "EA", "Fiber", None),
    ("Asphalt", "Asphalt", "Asphalt", "TON", "Civil", None),
    ("CON'70002", "FOC", "Patch cord 10m - CON'70002", "EA", "", None),
    ("CON'70004", "FOC", "Patch cord 5m - LC/APC - LC/UPC - CON'70004", "EA", "", None),
    ("Concret", "Concret", "Concret", "M3", "Civil", None),
    ("DWTMNSCCS-30001", "30001-Galvanized U-guard 1.5 height (60 mm OD) with minimum wall thickness of 2m", "30001-Galvanized U-guard 1.5 height (60 mm OD) with minimum wall thickness of 2mm and 60 micron of galvanising and 2-clamps", "EA", "Civil", None),
    ("DWTMNSCCS-50009", "50009-Optical Distribution Box (ODB) (4 ports with 1:4 Splitter)", "50009-Optical Distribution Box (ODB) (4 ports with 1:4 Splitter)", "EA", "Civil", None),
    ("DWTMNSCCS-50009-2", "Optical Distribution Box (ODB) (8 ports with 1x1:8 Splitter)", "Optical Distribution Box (ODB) (8 ports with 1x1:8 Splitter)", "EA", "Civil", None),
    ("DWTMNSCCS-50011-1", "Optical Distribution Box (ODB) (16 ports with 1:16 Splitter)", "Optical Distribution Box (ODB) (16 ports with 1:16 Splitter)", "EA", "Civil", None),
    ("OTHER001", "Trench", "Heavy Duty Grey Iron Cover and frame for Carriage Way D400( Heavy Duty)", "EA", "Civil", None),
    ("Rent", "", "نقليات", "EA", "", 2280.00),
    ("Transportation", "Transportation", "Transportation", "Each", "Civil", None),
]


def main():
    # 1. sign up (or sign in if the account already exists)
    st, body = req("POST", "/auth/v1/signup", {"email": EMAIL, "password": PASSWORD})
    token = (body or {}).get("access_token") if isinstance(body, dict) else None
    if not token:
        st, body = req("POST", "/auth/v1/token?grant_type=password", {"email": EMAIL, "password": PASSWORD})
        token = (body or {}).get("access_token") if isinstance(body, dict) else None
    if not token:
        raise SystemExit(f"auth failed: {st} {body}")
    print("authenticated:", EMAIL)

    # 2. create the company (idempotent: reuse if the profile already has one)
    st, company_id = req("POST", "/rest/v1/rpc/setup_company", {"p_company_name": COMPANY}, token)
    if st >= 300:
        st2, prof = req("GET", "/rest/v1/user_profiles?select=company_id&limit=1", token=token)
        company_id = prof[0]["company_id"] if isinstance(prof, list) and prof else None
        if not company_id:
            raise SystemExit(f"setup_company failed: {st} {company_id}")
    print("company:", company_id)

    # 3. project
    st, proj = req("POST", "/rest/v1/projects", {"company_id": company_id, "code": PROJECT_CODE, "name": PROJECT_NAME}, token, {"Prefer": "return=representation"})
    if st >= 300:
        st, proj = req("GET", f"/rest/v1/projects?company_id=eq.{company_id}&code=eq.{PROJECT_CODE}&select=id", token=token)
    project_id = proj[0]["id"] if isinstance(proj, list) else proj["id"]
    print("project:", project_id)

    # 4. material categories
    cats = {c for *_r, c, _p in [(m[0], m[1], m[2], m[3], m[4], m[5]) for m in MATERIALS] if c}
    cat_ids = {}
    for name in sorted(cats):
        st, row = req("POST", "/rest/v1/material_categories", {"company_id": company_id, "name": name}, token, {"Prefer": "return=representation"})
        if st >= 300:
            st, row = req("GET", f"/rest/v1/material_categories?company_id=eq.{company_id}&name=eq.{name}&select=id", token=token)
        cat_ids[name] = row[0]["id"] if isinstance(row, list) else row["id"]
    print("categories:", cat_ids)

    # 5. activities (project BOQ)
    acts = [
        {
            "company_id": company_id,
            "project_id": project_id,
            "code": code,
            "name_en": desc,
            "uom": uom or "EA",
            "unit_price": price,
            "sequence": i + 1,
        }
        for i, (code, _cat, desc, uom, price) in enumerate(WORK_ITEMS)
    ]
    st, res = req("POST", "/rest/v1/activities", acts, token, {"Prefer": "return=minimal"})
    print("activities:", st, len(acts) if st < 300 else res)

    # 6. materials (project-scoped)
    mats = [
        {
            "company_id": company_id,
            "project_id": project_id,
            "item_number": num,
            "short_description": (short or num)[:200],
            "long_description": long or None,
            "uom": uom or "EA",
            "category_id": cat_ids.get(cat) or None,
            "unit_cost": cost,
        }
        for num, short, long, uom, cat, cost in MATERIALS
    ]
    st, res = req("POST", "/rest/v1/materials", mats, token, {"Prefer": "return=minimal"})
    print("materials:", st, len(mats) if st < 300 else res)


if __name__ == "__main__":
    main()
