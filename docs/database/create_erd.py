#!/usr/bin/env python3
"""Create a Frutiger Aero pump database ERD from folder evidence.

Run: python3 create_erd.py
Outputs: pump_database_erd.svg, pump_database_erd.png, database_design.txt
SVG and notes use the standard library. PNG requires Pillow (pip install Pillow).
Edit TABLES and RELATIONS below to revise the model; rerun to regenerate.
Colors describe evidence for a datum, not approval of the proposed SQL schema.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CSV = "PROFILE_TRK30 2-2 R3 FL955_ML08333_34829_.csv"
G, Y = "green", "yellow"
COLORS = {
    G: ("#EFFCEB", "#278B35"),
    Y: ("#FFF8D7", "#AE7900"),
}
INK, MUTED, BORDER = "#173D51", "#5B7A8B", "#7DAEC8"


@dataclass(frozen=True)
class Field:
    name: str
    sql_type: str
    key: str = ""
    evidence: str = G
    source: str = "System-generated identifier or relational ownership key."
    nullable: bool = False


def f(name, sql_type, key="", source=None, evidence=G, nullable=False):
    return Field(name, sql_type, key, evidence,
                 source or "System-generated identifier or relational ownership key.", nullable)


@dataclass(frozen=True)
class Table:
    name: str
    purpose: str
    x: int
    y: int
    fields: tuple[Field, ...]
    unique: str = ""
    evidence: str = G
    sections: tuple[tuple[str, int, int], ...] = ()

    @property
    def width(self):
        return 3 * CARD + 2 * GAP if self.sections else CARD

    @property
    def height(self):
        rows = max(end-start for _,start,end in self.sections) if self.sections else len(self.fields)
        return HEADER + (25 if self.sections else 0) + ROW * rows + BOTTOM_PAD


WIDTH, HEIGHT = 2030, 1370
CARD, HEADER, ROW, BOTTOM_PAD = 420, 35, 20, 8
GAP = 90
X1 = 40
X2, X3, X4 = (X1 + i * (CARD + GAP) for i in (1, 2, 3))
TOP, ALARM_TOP, MID = 110, 505, 790

# These are application columns, not a generic vendor-parameter/value store.
# Each dispense stores its actual measurements and reference comparison values
# as named columns. The CSV has these 20 measurements in rows 31-50.
RESULT_FIELDS = [
    ("ready_pressure_psi", 31),
    ("ready_correction_ml", 32),
    ("pressure_match_pct", 33),
    ("flow_match_pct", 34),
    ("max_dispense_pressure_psi", 35),
    ("avg_dispense_pressure_psi", 36),
    ("cutoff_pressure_psi", 37),
    ("avg_dispense_rate_ml_s", 38),
    ("dispensed_motor_volume_ml", 39),
    ("air_detect_volume_ml", 40),
    ("dispensed_flow_volume_ml", 41),
    ("avg_filtration_delta_psi", 42),
    ("max_upstream_pressure_psi", 43),
    ("vent_duration_s", 44),
    ("min_fill_pressure_psi", 45),
    ("avg_fill_rate_ml_s", 46),
    ("fill_duration_s", 47),
    ("cycle_duration_s", 48),
    ("max_pressure_time_ms", 49),
    ("mini_pressure_match_pct", 50),
]

TABLES = [
    Table("pump", "Fleet identity and current configuration", X2, TOP, (
        f("pump_id", "bigint", "PK"),
        f("serial_number", "text", source="CSV row 3; SVID 1 (SVIDS p.3). Uniqueness policy still needs validation."),
        f("pump_name", "text", nullable=True, source="CSV row 15 SYSTEMNAME; SVID 18 (p.3)."),
        f("model_name", "text", nullable=True, source="CSV row 1; SVID 10 (p.3)."),
        f("firmware_version", "text", nullable=True, source="CSV row 2; SVID 11 (p.3)."),
        f("customer_name", "text", nullable=True, source="CSV row 14; SVID 12 (p.3). Sample is a placeholder."),
        f("fab_name", "text", nullable=True, source="CSV row 16 Fab25; SVID 13 (p.3)."),
        f("tool_name", "text", nullable=True, source="CSV row 17; SVID 14 (p.3)."),
        f("coater_name", "text", nullable=True, source="CSV row 18; SVID 15 (p.3)."),
        f("nozzle_name", "text", nullable=True, source="CSV row 19; SVID 16 (p.3)."),
        f("resist_name", "text", nullable=True, source="CSV row 20; SVID 17 (p.3)."),
        f("fluid_name", "text", nullable=True, source="CSV row 21; SVID 19 (p.3). Sample is a placeholder."),
        f("system_address", "integer", nullable=True, source="CSV row 4; SVID 775 (p.5); protocol p.5 address is local to its interface."),
        f("connection_details", "text", nullable=True, source="CSV row 5; deck slide 4 connection screenshot. Preserve original address:host:port:COM string."),
        f("module_type", "text", nullable=True, source="CSV row 6; SVID 772 (p.5)."),
    )),
    Table("alarm_event", "Optional storage of pump alarm history", X1, ALARM_TOP, (
        f("alarm_event_id", "bigint", "PK"),
        f("pump_id", "bigint", "FK"),
        f("alarm_number", "bigint", source="CommSpec p.154: ULONG AlarmNumber, unique within pump."),
        f("record_number", "bigint", source="CommSpec p.154: ULONG RecordNumber."),
        f("cycle_number", "bigint", source="CommSpec p.154: ULONG CycleNum; not necessarily a dispense."),
        f("occurred_at", "timestamptz", source="CommSpec pp.154-155: TimeStamp / UTC epoch."),
        f("alarm_code", "integer", source="CommSpec p.154: UINT16 Code; separate alarm-code document not supplied."),
        f("severity_code", "integer", source="CommSpec p.154: None=0, Information=1, Warning=2, Error=3, Critical=4."),
        f("alarm_data", "bigint", source="CommSpec pp.154-155: ULONG alarm-specific data."),
    ), "pump_id + alarm_number", Y),
    Table("pump_status", "Named status and comparison parameters", X1, TOP, (
        f("status_id", "bigint", "PK"),
        f("pump_id", "bigint", "FK"),
        f("observed_at", "timestamptz", source="System-generated collection time required to order history; not the dispense trigger time."),
        f("status_code", "integer", nullable=True, source="SVID 257 (p.3); CommSpec p.57 RTSTATUS.Status."),
        f("last_dispense_cycle", "bigint", nullable=True, source="SVID 1056 (p.9); CommSpec p.57 LastDispenseCycle."),
        f("last_confirmation_pct", "numeric", nullable=True, source="SVID 797 (p.5); CommSpec p.57 LastDispenseConfirmation_per."),
        f("uncleared_alarm_count", "integer", nullable=True, source="SVID 803 (p.6); CommSpec p.57 TotalAlarms."),
        f("dispense_pressure_psi", "numeric", nullable=True, source="SVID 513 (SVIDS p.5) or scaled 269/1293; named application measurement in PSI."),
        f("fill_pressure_psi", "numeric", nullable=True, source="SVID 514 (SVIDS p.5) or scaled 270/1294; named application measurement in PSI."),
        f("n2_supply_psi", "numeric", nullable=True, source="SVID 287 (SVIDS p.4); verify centi-PSI scaling in collector."),
        f("vacuum_supply_psi", "numeric", nullable=True, source="SVID 288 (SVIDS p.4); verify centi-PSI scaling in collector."),
        f("fluid_viscosity_cp", "numeric", nullable=True, source="SVID 776 (SVIDS p.5); selected comparison parameter, fluid viscosity in cP."),
        f("ready_pressure_setpoint_psi", "numeric", nullable=True, source="SVID 1285 (SVIDS p.9), ReadyPressureSetpoint_mPSI; collector converts to PSI."),
        f("filtration_setpoint_psi", "numeric", nullable=True, source="SVID 1295 (SVIDS p.9); confirm pressure scaling in CommSpec before collection."),
        f("is_online", "boolean", evidence=Y, nullable=True, source="Proposed dashboard health inference from collection success; timeout/staleness rule not specified."),
    )),
    Table("dispense_sample", "Time-series measurements belonging to a dispense", X4, MID, (
        f("dispense_id", "bigint", "PK FK"),
        f("sample_index", "integer", "PK", source="System-generated zero-based row index; CommSpec p.159 uses sample indices."),
        f("elapsed_s", "numeric", source="CSV row 52 Time(sec), values include pre-trigger negative times."),
        f("dispense_pressure_psi", "numeric", nullable=True, source="CSV column 2."),
        f("fill_pressure_psi", "numeric", nullable=True, source="CSV column 3."),
        f("dispense_position_ml", "numeric", nullable=True, source="CSV column 4."),
        f("fill_position_ml", "numeric", nullable=True, source="CSV column 5."),
        f("dispense_current_ma", "numeric", nullable=True, source="CSV column 6."),
        f("status_code", "integer", nullable=True, source="CSV column 7."),
        f("valve_bits", "integer", nullable=True, source="CSV column 8; UINT16 bit field."),
        f("flow_ml_s", "numeric", nullable=True, source="CSV column 9."),
        f("n2_supply_psi", "numeric", nullable=True, source="CSV column 10. Availability through profile API must be checked."),
        f("vacuum_supply_psi", "numeric", nullable=True, source="CSV column 11. Availability through profile API must be checked."),
    )),
    Table("reference_profile", "Uploaded reusable comparison baseline", X3, TOP, (
        f("reference_profile_id", "bigint", "PK"),
        f("pump_id", "bigint", "FK"),
        f("cycle_number", "bigint", source="CSV row 11 CYCLENUM; CommSpec pp.20-21."),
        f("recipe_number", "integer", nullable=True, source="CSV row 8 RECIPE 1; CommSpec p.97 reference associated with recipe."),
        f("triggered_at", "timestamptz", nullable=True, source="CSV row 13 TIMESTAMP numeric epoch; CommSpec p.21 Time."),
        f("firmware_version", "text", nullable=True, source="CSV row 2. Retain version that produced this file."),
        f("sample_interval_ms", "integer", source="CSV row 22: 5 ms; CommSpec p.159."),
        f("prefill_time_s", "numeric", nullable=True, source="CSV row 23."),
        f("cycle_start_s", "numeric", nullable=True, source="CSV row 24."),
        f("dispense_end_s", "numeric", nullable=True, source="CSV row 25."),
        f("filtration_end_s", "numeric", nullable=True, source="CSV row 26."),
        f("cycle_end_s", "numeric", nullable=True, source="CSV row 27."),
        f("fill_end_s", "numeric", nullable=True, source="CSV row 28."),
        f("source_filename", "text", nullable=True, source="Supplied CSV file; deck slide 3 requests upload and database storage."),
        f("source_file", "bytea", nullable=True, source="Preserve uploaded file bytes, including original metadata and reference column. Database blob storage is the draft choice."),
        f("file_exported_at", "timestamptz", nullable=True, source="CSV row 10 FILE_TIMESTAMP; separate from trigger and import times."),
        f("imported_at", "timestamptz", source="System-generated ingestion/upload time."),
    )),
    Table("dispense", "One discrete action, including its trace metadata", X1, MID, (
        f("dispense_id", "bigint", "PK"),
        f("pump_id", "bigint", "FK"),
        f("cycle_number", "bigint", source="CSV rows 11,30; SVID 1069 (p.9); CommSpec p.89 Cycle."),
        f("triggered_at", "timestamptz", source="CSV row 13 epoch; SVID 1071 (p.9); CommSpec p.89 Time."),
        f("recipe_number", "integer", nullable=True, source="SVID 847 (p.7); CommSpec p.89 RecipeNum."),
        f("job_info", "text", nullable=True, source="SVID 21 (p.3); CommSpec p.89 JobInfo."),
        f("reference_cycle_number", "bigint", nullable=True, source="CSV row 30 reference column = 34812; SVID 1070 (p.9). CSV row 12 is blank and is preserved verbatim in source_file, not in a second application column."),
        f("reference_profile_id", "bigint", "FK", evidence=Y, nullable=True, source="Proposed immutable link to the exact stored reference used; resolve by pump, recipe and cycle only with evidence."),
        f("firmware_version", "text", nullable=True, source="CSV row 2: capture-time firmware version, distinct from current pump configuration."),
        f("sample_interval_ms", "integer", nullable=True, source="CSV row 22: 5 ms; CommSpec p.159. NULL if trace collection is unavailable."),
        f("prefill_time_s", "numeric", nullable=True, source="CSV row 23."),
        f("cycle_start_s", "numeric", nullable=True, source="CSV row 24."),
        f("dispense_end_s", "numeric", nullable=True, source="CSV row 25."),
        f("filtration_end_s", "numeric", nullable=True, source="CSV row 26."),
        f("cycle_end_s", "numeric", nullable=True, source="CSV row 27."),
        f("fill_end_s", "numeric", nullable=True, source="CSV row 28."),
        f("source_filename", "text", nullable=True, source="Supplied CSV file name; preserve captured event file when available."),
        f("source_file", "bytea", nullable=True, source="Original event CSV preserves source metadata verbatim; all sample rows belong to this dispense."),
        f("file_exported_at", "timestamptz", nullable=True, source="CSV row 10 FILE_TIMESTAMP; distinct from the dispense trigger."),
        f("imported_at", "timestamptz", source="System-generated ingestion time; repeat imports resolve to the same dispense identity."),
    ) + tuple(f(name, "numeric", nullable=True,
                source=f"CSV row {row}, CYCLE column: actual summary measurement; CommSpec pp.89-96.")
              for name, row in RESULT_FIELDS)
      + tuple(f("ref_" + name, "numeric", nullable=True,
                source=f"CSV row {row}, reference column: comparison value reported for this dispense; CommSpec pp.89-96. Retain even if the baseline file is unavailable.")
              for name, row in RESULT_FIELDS),
          "pump_id + cycle_number", sections=(
              ("event / trace metadata", 0, 20),
              ("measurements", 20, 40),
              ("reference values used", 40, 60),
          )),
]


# Both series use the same measured channels and units. Each table has one
# unambiguous owner: an actual event or an uploaded comparison baseline.
sample_fields = next(t for t in TABLES if t.name == "dispense_sample").fields[1:]
TABLES.append(Table("reference_sample", "Time-series points in an uploaded reference", X4, TOP, (
    f("reference_profile_id", "bigint", "PK FK"),
) + sample_fields))


@dataclass(frozen=True)
class Relation:
    parent: str
    child: str
    fk: str
    parent_count: str
    child_count: str
    evidence: str
    points: tuple[tuple[int, int], ...]
    label: str = ""


T = {t.name: t for t in TABLES}
bottom = lambda name: T[name].y + T[name].height


def edge(name, side, offset):
    """Attach a relationship to a table edge so it follows the table layout."""
    table = T[name]
    if side == "left":
        return table.x, table.y + offset
    if side == "right":
        return table.x + table.width, table.y + offset
    if side == "top":
        return table.x + offset, table.y
    if side == "bottom":
        return table.x + offset, bottom(name)
    raise ValueError(f"Unknown side: {side}")


RELATIONS = [
    Relation("pump", "pump_status", "pump_id", "1", "0..*", G,
             (edge("pump", "left", 80), edge("pump_status", "right", 80))),
    Relation("pump", "alarm_event", "pump_id", "1", "0..*", Y,
             (edge("pump", "left", 310), (X2-GAP/2, TOP + 310), (X2-GAP/2, ALARM_TOP+110),
              edge("alarm_event", "right", 110))),
    Relation("pump", "dispense", "pump_id", "1", "0..*", G,
             (edge("pump", "bottom", CARD/2), edge("dispense", "top", X2-X1+CARD/2))),
    Relation("pump", "reference_profile", "pump_id", "1", "0..*", G,
             (edge("pump", "right", 80), edge("reference_profile", "left", 80))),
    Relation("dispense", "dispense_sample", "dispense_id", "1", "0..*", G,
             (edge("dispense", "right", 80), edge("dispense_sample", "left", 80))),
    Relation("reference_profile", "reference_sample", "reference_profile_id", "1", "0..*", G,
             (edge("reference_profile", "right", 80), edge("reference_sample", "left", 80))),
    Relation("reference_profile", "dispense", "reference_profile_id", "0..1", "0..*", Y,
             (edge("reference_profile", "bottom", CARD/2), edge("dispense", "top", X3-X1+CARD/2)), "reference used"),
]


class Drawing:
    """The same primitives generate editable SVG and a matching PNG."""
    def __init__(self, png=True):
        self.svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" viewBox="0 0 {WIDTH} {HEIGHT}">',
                    '<title>Entegris pump database - evidence-colored ERD draft</title>',
                    '<desc>Frutiger Aero style. Green indicates documented or inherent data. Yellow indicates proposed data or relationships. SQL types and constraints are provisional.</desc>',
                    '<defs><filter id="glass-shadow" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="7"/></filter></defs>']
        self.gradient_count = 0
        self.im = self.draw = None
        self.fonts = {}
        if png:
            try:
                from PIL import Image, ImageDraw
                self.im = Image.new("RGB", (WIDTH, HEIGHT), "white")
                self.draw = ImageDraw.Draw(self.im)
            except ImportError:
                print("Pillow is unavailable: writing SVG and notes only. Install Pillow to also create PNG.")

    def font(self, size, bold=False):
        from PIL import ImageFont
        key = (size, bold)
        if key not in self.fonts:
            names = [
                f"/System/Library/Fonts/Supplemental/Arial{' Bold' if bold else ''}.ttf",
                f"/usr/share/fonts/truetype/dejavu/DejaVuSans{'-Bold' if bold else ''}.ttf",
                f"C:/Windows/Fonts/segoeui{'b' if bold else ''}.ttf",
            ]
            for name in names:
                if Path(name).exists():
                    self.fonts[key] = ImageFont.truetype(name, size)
                    break
            else:
                self.fonts[key] = ImageFont.load_default(size=size)
        return self.fonts[key]

    def rect(self, x, y, w, h, fill="white", stroke=None, radius=0):
        self.svg.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" fill="{fill or "none"}" stroke="{stroke or "none"}"/>')
        if self.draw:
            if radius:
                self.draw.rounded_rectangle((x, y, x+w, y+h), radius, fill, stroke, width=1)
            else:
                self.draw.rectangle((x, y, x+w, y+h), fill, stroke, width=1)

    def gradient(self, x, y, w, h, stops, radius=0, stroke=None):
        """Vertical gradients rendered natively in both SVG and Pillow."""
        self.gradient_count += 1
        ident = f"gradient-{self.gradient_count}"
        self.svg.append(f'<defs><linearGradient id="{ident}" x1="0" y1="0" x2="0" y2="1">'
                        + ''.join(f'<stop offset="{p}" stop-color="{c}"/>' for p,c in stops)
                        + '</linearGradient></defs>')
        self.svg.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" fill="url(#{ident})" stroke="{stroke or "none"}"/>')
        if self.draw:
            from PIL import Image, ImageColor, ImageDraw
            wi,hi = int(w),int(h)
            tile = Image.new("RGB", (wi,hi))
            td = ImageDraw.Draw(tile)
            colors = [(p,ImageColor.getrgb(c)) for p,c in stops]
            for row in range(hi):
                fraction = row / max(1,hi-1)
                pair = next(((a,b) for a,b in zip(colors,colors[1:]) if a[0] <= fraction <= b[0]), (colors[-2],colors[-1]))
                (a,ca),(b,cb) = pair
                mix = (fraction-a)/(b-a)
                color = tuple(round(v+(z-v)*mix) for v,z in zip(ca,cb))
                td.line((0,row,wi,row), fill=color)
            mask = Image.new("L", (wi,hi),0)
            ImageDraw.Draw(mask).rounded_rectangle((0,0,wi-1,hi-1),radius,fill=255)
            self.im.paste(tile,(int(x),int(y)),mask)
            if stroke:
                self.draw.rounded_rectangle((x,y,x+w,y+h),radius,outline=stroke,width=1)

    def ellipse(self, x, y, w, h, fill, opacity=1, stroke=None):
        self.svg.append(f'<ellipse cx="{x+w/2}" cy="{y+h/2}" rx="{w/2}" ry="{h/2}" fill="{fill}" opacity="{opacity}" stroke="{stroke or "none"}"/>')
        if self.draw:
            from PIL import Image, ImageColor, ImageDraw
            import math
            x0,y0 = math.floor(x),math.floor(y)
            layer = Image.new("RGBA",(math.ceil(w)+2,math.ceil(h)+2))
            draw = ImageDraw.Draw(layer)
            rgba = ImageColor.getrgb(fill)+(round(opacity*255),)
            outline = ImageColor.getrgb(stroke)+(round(opacity*255),) if stroke else None
            draw.ellipse((x-x0,y-y0,x-x0+w,y-y0+h),fill=rgba,outline=outline,width=1)
            self.im.paste(layer,(x0,y0),layer)

    def polygon(self, points, fill, opacity=1):
        coordinates = " ".join(f"{x:.1f},{y:.1f}" for x,y in points)
        self.svg.append(f'<polygon points="{coordinates}" fill="{fill}" opacity="{opacity}"/>')
        if self.draw:
            from PIL import Image, ImageColor, ImageDraw
            layer = Image.new("RGBA",self.im.size)
            ImageDraw.Draw(layer).polygon(points,fill=ImageColor.getrgb(fill)+(round(opacity*255),))
            self.im.paste(layer,(0,0),layer)

    def shadow(self, x, y, w, h):
        self.svg.append(f'<rect x="{x+2}" y="{y+6}" width="{w}" height="{h}" rx="12" fill="#1D648B" opacity=".22" filter="url(#glass-shadow)"/>')
        if self.draw:
            from PIL import Image, ImageDraw, ImageFilter
            layer = Image.new("RGBA",self.im.size)
            ImageDraw.Draw(layer).rounded_rectangle((x+2,y+6,x+w+2,y+h+6),12,fill=(29,100,139,56))
            layer = layer.filter(ImageFilter.GaussianBlur(7))
            self.im.paste(layer,(0,0),layer)

    def orb(self, x, y, size, evidence=G):
        stops = ((0,"#F7FFE9"),(.42,"#A1E966"),(.5,"#50B429"),(1,"#26902C")) if evidence==G else (
            (0,"#FFFFE8"),(.42,"#FFEB7D"),(.5,"#E5B52B"),(1,"#B57C09"))
        self.gradient(x,y,size,size,stops,size/2,COLORS[evidence][1])
        self.ellipse(x+size*.2,y+size*.1,size*.55,size*.35,"#FFFFFF",.65)

    def text(self, x, y, value, size=19, fill=INK, bold=False, anchor="start"):
        # y is the top of the text bounding box in both formats.
        self.svg.append(f'<text x="{x}" y="{y + size * .9}" font-family="Arial, Helvetica, sans-serif" font-size="{size}" font-weight="{700 if bold else 400}" text-anchor="{anchor}" fill="{fill}">{escape(str(value))}</text>')
        if self.draw:
            font = self.font(size, bold)
            box = self.draw.textbbox((0, 0), str(value), font=font)
            length = self.draw.textlength(str(value), font=font)
            offset = length / 2 if anchor == "middle" else length if anchor == "end" else 0
            self.draw.text((x-offset, y-box[1]), str(value), font=font, fill=fill)

    def line(self, points, color=BORDER, width=2, dashed=False):
        coordinates = " ".join(f"{x},{y}" for x,y in points)
        dash_attribute = ' stroke-dasharray="7 6"' if dashed else ""
        self.svg.append(f'<polyline points="{coordinates}" fill="none" stroke="{color}" '
                        f'stroke-width="{width}" stroke-linejoin="round"{dash_attribute}/>')
        if self.draw:
            if not dashed:
                self.draw.line(points, fill=color, width=width)
            else:
                import math
                for (x1,y1),(x2,y2) in zip(points, points[1:]):
                    length=math.hypot(x2-x1,y2-y1)
                    for start in range(0, int(length), 13):
                        end=min(start+7,length)
                        self.draw.line((x1+(x2-x1)*start/length,y1+(y2-y1)*start/length,
                                        x1+(x2-x1)*end/length,y1+(y2-y1)*end/length), fill=color,width=width)

    def badge(self, x, y, label, color):
        w = len(label) * 8 + 8
        self.gradient(x-w/2,y-2,w,20,((0,"#FFFFFF"),(1,"#E0F5FC")),8,"#B4D5E4")
        self.text(x,y+1,label,13,color,True,"middle")

    def save(self, folder):
        (folder / "pump_database_erd.svg").write_text("\n".join(self.svg + ["</svg>"]), encoding="utf-8")
        if self.im:
            self.im.save(folder / "pump_database_erd.png")


def cardinality_position(point, toward):
    x,y=point; tx,ty=toward
    if tx != x:
        return x + (25 if tx>x else -25), y-20
    return x+25, y + (6 if ty>y else -20)


def render(folder, png=True):
    import math
    d = Drawing(png)
    d.gradient(0,0,WIDTH,HEIGHT,((0,"#98D6F3"),(.35,"#E3F7FF"),(.78,"#C7EAF4"),(1,"#89CBCF")))
    # Soft sky, water bubbles and green landscape belong to the backdrop.
    for x,y,w,h,opacity in [(45,1150,170,170,.2),(245,1280,70,70,.22),
                            (1500,1160,105,105,.25),(1660,1240,45,45,.35),
                            (1970,370,120,120,.15),(700,490,48,48,.3)]:
        x,y = x*WIDTH/2330, y*HEIGHT/1500
        d.ellipse(x,y,w,h,"#FFFFFF",opacity,"#FFFFFF")
        d.ellipse(x+w*.15,y+h*.1,w*.45,h*.22,"#FFFFFF",min(1,opacity*2))
    xs = list(range(0,WIDTH+12,12))
    back_hill = [(x,HEIGHT-85-110*math.exp(-((x-WIDTH*.22)/(WIDTH*.3))**2)+25*math.sin(x/(WIDTH*.14))) for x in xs]
    front_hill = [(x,HEIGHT-30-55*math.sin(x/(WIDTH*.28)+.3)) for x in xs]
    d.polygon(back_hill+[(WIDTH,HEIGHT),(0,HEIGHT)],"#65BC46",.68)
    d.line(back_hill,"#DAFFC3",3)
    d.polygon(front_hill+[(WIDTH,HEIGHT),(0,HEIGHT)],"#219D8C",.62)
    d.line(front_hill,"#C0F8F0",2)
    d.gradient(0,0,WIDTH,84,((0,"#F0FBFF"),(.46,"#C4EAFB"),(.5,"#ACDEF5"),(1,"#E5F7FF")))
    d.line(((0,84),(WIDTH,84)),"#FFFFFF",2)
    d.gradient(40,16,35,35,((0,"#DFF9FF"),(.44,"#66CFEC"),(.5,"#158FBF"),(1,"#126DAB")),18,"#4D9FBF")
    d.ellipse(47,20,20,10,"#FFFFFF",.75)
    d.text(90,22,"Entegris Pump Database",28,"#FFFFFF",True)
    d.text(90,21,"Entegris Pump Database",28,"#185A80",True)
    d.text(WIDTH-50,28,"PHYSICAL ERD  /  DRAFT",13,"#376F8E",True,"end")
    d.orb(40,61,12,G)
    d.text(60,62,"Known / inherent",14)
    d.orb(230,61,12,Y)
    d.text(250,62,"Tentative",14)
    d.text(420,62,"PK = primary key   FK = foreign key   ? = nullable   0..* = many",14,MUTED)

    for r in RELATIONS:
        color = COLORS[r.evidence][1]
        d.line(r.points,"#F3FDFF",5,r.evidence==Y)
        d.line(r.points,color,2,r.evidence==Y)
        for point,toward,label in [(r.points[0],r.points[1],r.parent_count),
                                   (r.points[-1],r.points[-2],r.child_count)]:
            d.badge(*cardinality_position(point,toward),label,color)
        if r.label:
            label_x = (r.points[0][0] + r.points[-1][0]) / 2
            label_y = (r.points[0][1] + r.points[-1][1]) / 2 - 9
            d.badge(label_x,label_y,r.label,color)

    for t in TABLES:
        _,accent=COLORS[t.evidence]
        d.shadow(t.x,t.y,t.width,t.height)
        d.gradient(t.x,t.y,t.width,t.height,((0,"#FFFFFF"),(.6,"#F9FDFF"),(1,"#EAF5FB")),12,BORDER)
        d.gradient(t.x+1,t.y+1,t.width-2,HEADER-1,
                   ((0,"#86C5E7"),(.46,"#459ECF"),(.5,"#167DB8"),(1,"#4BA0CE")),11,"#60A2C8")
        d.line(((t.x+12,t.y+2),(t.x+t.width-12,t.y+2)),"#D4F2FF",1)
        d.orb(t.x+11,t.y+11,12,t.evidence)
        d.text(t.x+33,t.y+10,t.name,17,"#245B7D",True)
        d.text(t.x+33,t.y+9,t.name,17,"#FFFFFF",True)
        d.line(((t.x+1,t.y+HEADER),(t.x+t.width-1,t.y+HEADER)),"#87BCD8",1)
        sections = t.sections or (("", 0, len(t.fields)),)
        column_width = t.width / len(sections)
        body_top = t.y + HEADER + (25 if t.sections else 0)
        for column, (label, start, end) in enumerate(sections):
            x = t.x + column * column_width
            if t.sections:
                d.text(x+12,t.y+HEADER+7,label,12,"#357799",True)
            if column:
                d.line(((x,t.y+HEADER),(x,t.y+t.height-BOTTOM_PAD)),"#C5DDEB",1)
            for i,field in enumerate(t.fields[start:end]):
                y=body_top+i*ROW
                _,field_accent=COLORS[field.evidence]
                if field.evidence == Y:
                    d.rect(x+4,y+1,column_width-8,ROW-2,"#FFF7D8",radius=4)
                d.orb(x+10,y+5,9,field.evidence)
                d.text(x+26,y+4,field.key,10,field_accent,True)
                d.text(x+65,y+3,field.name,14,INK)
                d.text(x+column_width-10,y+4,field.sql_type+(" ?" if field.nullable else ""),12,MUTED,anchor="end")

    d.save(folder)


def write_notes(folder):
    notes = [
        "ENTEGRIS PUMP DATABASE - DESIGN AND EVIDENCE",
        "==========================================",
        "",
        "This is a proposed physical-style relational design, not an existing database.",
        "Green = data explicitly in the supplied files, or inherent storage features",
        "such as record IDs, ownership FKs, collection timestamps and sample indices.",
        "Yellow = proposed features, derived values, uncertain links or optional retention.",
        "All SQL types, table splits, nullability and uniqueness policies are draft choices.",
        "Types use PostgreSQL-style spelling as an illustrative physical target.",
        "Numeric precision and lengths must be set after validating device ranges.",
        "",
        "WHAT TO STORE",
        "- Pump identity, installation names and connection configuration.",
        "- Timestamped pump_status rows with explicitly named operating measurements and parameters.",
        "- Each dispense's cycle, trigger time, recipe and confirmation metrics.",
        "- Each dispense's trace metadata, original file and directly owned sample rows.",
        "- Uploaded reference profiles and, tentatively, which reference each dispense used.",
        "- Reference time-series points in reference_sample, with the same units/channels as actual samples.",
        "- Optionally, pump alarm history (documented payload; project retention unconfirmed).",
        "",
        "SOURCE FILES",
        "- Pump Interface Project.pptx slides 2-3: problem and requested scope; slide 4 screenshots.",
        "- " + CSV + ": physical line numbers in field evidence below, one-based.",
        "- SVIDS-V1011.pdf pp.3-9: identifier, size, type, field and description; p.10: firmware changes.",
        "- CommSpec-V1011.pdf pp.16,20-21,57,65-97,154-155,159-165: relevant structures.",
        "- Entegris_Communications_Protocol.pdf pp.3,5,7-10: serial/network addressing.",
        "  Page numbers refer to PDF page order, not extracted-text line numbers.",
        "",
        "CONCRETE SAMPLE",
        "Pump ML08333, IntelliGen LV, Fab25 / TRK30 / 2-2 / R3 / FL955.",
        "System address 2; connection details 2:10.25.85.52:8888:COM8.",
        "Cycle 34829; recipe context RECIPE 1; V1011 Nov 08 2024 / build 1536.",
        "2,152 nonblank sample rows, 5 ms interval, elapsed range -2.000 to 8.755 s.",
        "20 dispense-confirmation metric rows with cycle and reference values.",
        "File timestamp epoch 1776666127; dispense trigger epoch 1776666114.",
        "A file export time is distinct from dispense time and database import time.",
        "Customer and fluid names are placeholders in this sample, not verified real names.",
        "",
        "IMPORTANT MODELING DECISIONS",
        "1. A pump is the durable identity; an interface-local address is not a global pump ID.",
        "   Treat a future serial-number unique constraint as tentative until inventory is checked.",
        "2. The application owns the database model. There are no SVID tables, generic parameter",
        "   dictionaries, wire types or parameter/value rows. Pump, status, dispense, sample and",
        "   reference_profile are application objects with named columns. SVID numbers below are source",
        "   citations only; they are not database data or identifiers.",
        "3. A collector/adapter selects the needed device values, decodes the response, applies",
        "   the firmware-specific scale and converts to the column's canonical unit before storage.",
        "   Keep the firmware/SVID mapping in integration code or configuration. Unknown firmware",
        "   must not be silently decoded using an incompatible mapping. Device firmware stays as",
        "   pump/dispense/reference metadata useful for diagnostics, not a foreign key into a wire dictionary.",
        "   Preserve signed values. SQL integer accommodates UINT16; bigint accommodates ULONG.",
        "4. pump_status.observed_at is a collector timestamp. The status row contains selected",
        "   status, pressure and configuration comparison fields. These are an initial set to",
        "   review against the dashboard requirements; their values are documented in the sources.",
        "   A multi-command collection is not guaranteed atomic. If timing matters, specify a",
        "   collection window or separate measurement times. Poll frequency/retention remain open.",
        "5. Summary results are fields on dispense. The 20 actual measurements each have a named",
        "   numeric column with the unit in its name. Twenty ref_ columns retain the corresponding",
        "   comparison values reported for that event, even if the baseline file is unavailable.",
        "   Reference comparison snapshots preserve historical outcomes when baselines change.",
        "   Missing actual or reference values stay NULL. There is no separate results table.",
        "   The dispense box has three field groups for readability; they are one table and one row",
        "   per event, not three objects. Groups: event metadata, measurements, reference values.",
        "6. A dispense is one discrete pump action. Its single trace belongs to that event; its",
        "   trace metadata lives on dispense, and dispense_sample rows link directly to dispense_id.",
        "   There is no separate actual-profile entity or multiple-profile relationship. Missing",
        "   collection is a data gap, not a second kind of action. Repeat imports of the same",
        "   pump/cycle update or deduplicate the same event; they must not create a new dispense.",
        "   reference_profile is the uploaded reusable comparison baseline requested in the deck.",
        "   On upload, parse the baseline CSV once, convert to canonical units, and store its",
        "   metadata in reference_profile and time-series points in reference_sample. Preserve",
        "   the original file in source_file for provenance. The queried trace comes from sample",
        "   rows; normal display/comparison does not need to reparse the file. Import metadata and",
        "   points atomically so a failed upload does not expose a partially imported baseline.",
        "   A baseline can originate from a cycle not otherwise in captured dispense history.",
        "   Require the dispense and referenced baseline to have the same pump_id, and verify",
        "   recipe compatibility when resolving the link. Keep reference versions immutable so",
        "   replacement cannot change an old dispense's comparison baseline.",
        "   Plot both sample tables using elapsed_s relative to the dispense trigger, including",
        "   negative pre-trigger times. If sample intervals differ, align/resample in comparison",
        "   code; do not join by sample_index alone or overwrite the stored original points.",
        "7. CSV row 12 REFCYCLENUM is empty, but the comparison section in row 30 identifies",
        "   reference cycle 34812. The application stores reference_cycle_number from the comparison",
        "   information. Preserve the original blank header in the uploaded file, not as a second",
        "   competing application field. Resolve conflicts explicitly if both contain different values.",
        "   reference_profile_id stays NULL until the actual reference artifact can be identified.",
        "8. Store source-file bytes in the database in this draft, satisfying the requested upload storage.",
        "   Original bytes also preserve installation metadata at capture time, module/server versions,",
        "   file-type revision and any unmodeled header. Object storage plus a URI is an alternative",
        "   physical choice to confirm later. No reference trace is invented from its summary metrics.",
        "9. dispense_sample and reference_sample share the CSV time column and all ten channels.",
        "   Actual points belong to dispense_id; reference points belong to reference_profile_id.",
        "   PK(owner_id, sample_index) orders each series and prevents duplicate indexed points.",
        "   Negative elapsed time is valid pre-trigger data. Missing channels are NULL, not zero.",
        "   N2 and vacuum are present in the CSV; confirm how the collector obtains them because",
        "   the profile appendix lists only the original eight trace channels. Wide sample rows are",
        "   a simple initial design; partitioning/compression or a channel-value layout can be chosen",
        "   after real dispense frequency, duration and retention volume are known.",
        "10. The deck says only the last dispense is available; CommSpec p.159 says profiles persist",
        "    for three cycles or until reset, while saved references persist until replaced. Confirm",
        "    behavior on deployed firmware. Collect promptly; the database cannot recover missed traces.",
        "11. The current dashboard can query each pump's latest snapshot; offline/stale status needs",
        "    an agreed freshness rule. Collection failures must not become successful empty snapshots.",
        "12. Alarm rows describe real documented payloads, but persistent alarm history is optional",
        "    in this draft. Alarm cycles include non-dispense events; do not require an FK to dispense.",
        "    Do not invent human-readable code descriptions: the referenced alarm-code catalog is absent.",
        "13. Do not assume every future import has complete metadata. Nullability and duplicate-import",
        "    handling need validation. The draft UNIQUE(pump_id, cycle_number) assumes device cycle",
        "    records remain unique; confirm resets/replacements and add a device epoch if needed.",
        "14. Use documented numeric epochs for UTC times when valid, retaining original text in the file.",
        "    Do not assign a timezone to a human-readable CSV timestamp without checking the exporter.",
        "",
        "DRAFT INDEXES AND CHECKS FOR A LATER PHYSICAL ERD",
        "- pump_status(pump_id, observed_at DESC) for fleet latest status and history.",
        "- dispense(pump_id, triggered_at DESC), with draft UNIQUE(pump_id, cycle_number).",
        "- reference_profile(pump_id, recipe_number, cycle_number) for baseline lookup.",
        "- dispense_sample PK(dispense_id, sample_index); sample_index >= 0, interval > 0 when known.",
        "- reference_sample PK(reference_profile_id, sample_index) for indexed reference trace retrieval.",
        "- Optional alarm_event UNIQUE(pump_id, alarm_number), index (pump_id, occurred_at DESC).",
        "- Index other FKs as workload requires. Preserve history on pump retirement; do not cascade",
        "  deletion from a pump by default. Retention and delete behavior are still policy choices.",
        "",
        "OPEN DECISIONS (YELLOW)",
        "- Target database engine, precision/lengths, retention duration and expected ingest rate.",
        "- Which named comparison parameters to include, their collection frequency and retention.",
        "- Supported firmware builds and the adapter's verified field/scale mapping.",
        "- Connectivity/staleness rules and collection reliability.",
        "- Exact reference association, upload matching and duplicate-file handling.",
        "- Whether alarm history and per-recipe confirmation limits are required. Limits are documented",
        "  but not modeled yet; define a domain-specific rule object if this becomes an app feature.",
        "- Whether fab/tool/coater/nozzle names need separate managed entities or installation history.",
        "- Whether users, permissions, recipe versions or maintenance records are needed. None is",
        "  asserted as required by the project files, so those tables are omitted from this draft.",
        "",
        "TABLE AND FIELD EVIDENCE",
    ]
    for t in TABLES:
        notes += ["", t.name.upper(), t.purpose,
                  "Table requirement: " + ("tentative retention" if t.evidence==Y else "supported by project data/scope")]
        for field in t.fields:
            notes.append(f"  [{field.evidence.upper()}] {field.name}: {field.sql_type}"
                         f"{' NULL' if field.nullable else ' NOT NULL'} {field.key}\n    {field.source}")
        if t.unique:
            notes.append("  Draft unique constraint: " + t.unique)
    notes += ["", "RELATIONSHIPS"]
    for r in RELATIONS:
        notes.append(f"  [{r.evidence.upper()}] {r.child}.{r.fk} -> {r.parent}."
                     f"{next(v.name for v in T[r.parent].fields if 'PK' in v.key)}: "
                     f"each child has {r.parent_count} parent; each parent has {r.child_count} children.")
    notes += ["", "REGENERATE", "  python3 create_erd.py", "  python3 create_erd.py --no-png   # standard library only",
              "  pip install Pillow             # PNG dependency if needed",
              "Edit TABLES and RELATIONS in create_erd.py, then rerun.", ""]
    (folder / "database_design.txt").write_text("\n".join(notes), encoding="utf-8")


def validate():
    assert len(T) == len(TABLES), "Duplicate table names"
    for table in TABLES:
        assert any("PK" in field.key for field in table.fields)
        assert len({field.name for field in table.fields}) == len(table.fields)
        assert table.y + table.height < HEIGHT - 70
        assert table.x + table.width < WIDTH
        if table.sections:
            displayed = [i for _,start,end in table.sections for i in range(start,end)]
            assert displayed == list(range(len(table.fields))), "Every field must be displayed exactly once"
    for relation in RELATIONS:
        assert relation.parent in T and relation.child in T
        field = next(field for field in T[relation.child].fields if field.name == relation.fk)
        assert "FK" in field.key
        assert (relation.parent_count == "0..1") == field.nullable


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=ROOT)
    parser.add_argument("--no-png", action="store_true")
    args = parser.parse_args()
    validate()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    render(args.out_dir, not args.no_png)
    write_notes(args.out_dir)
    print(f"Generated ERD and evidence notes in {args.out_dir.resolve()}")


if __name__ == "__main__":
    main()
