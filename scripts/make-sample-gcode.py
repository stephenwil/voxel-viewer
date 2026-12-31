#!/usr/bin/env python3
"""Generate public/samples/multicolor-arch.gcode: a compact, realistic multi-colour
sliced G-code sample showcasing walls, sparse infill, overhangs, bridges,
solid/top/bottom surfaces, tool changes, and a grounded prime tower.
"""
from pathlib import Path
import math

OUT = Path(__file__).resolve().parent.parent / "public" / "samples" / "multicolor-arch.gcode"

# Bed centre (mm)
CX, CY = 110.0, 110.0
# Prime tower position (mm, neatly beside the +X side, grounded on bed)
PT_X0, PT_Y0 = 128.0, 106.0
PT_W, PT_H = 5.0, 8.0

NOZZLE = 0.40
WIDTH = 0.42
SOLID_STEP = 0.38  # slight bead overlap for airtight solid/top/bottom surfaces
LAYER_H = 0.20
FILAMENT_AREA = math.pi * (1.75 / 2.0) ** 2

# Colours: Charcoal Slate, Emerald, Amber Gold, Crisp White
COLORS = ["#334155", "#10B981", "#F59E0B", "#F8FAFC"]


class GcodeWriter:
    def __init__(self) -> None:
        self.lines: list[str] = []
        self.x = 0.0
        self.y = 0.0
        self.z = 0.0
        self.tool = 0
        self.feature = ""

    def raw(self, line: str) -> None:
        self.lines.append(line)

    def set_feature(self, name: str, width: float = WIDTH) -> None:
        if self.feature != name:
            self.lines.append(f";TYPE:{name}")
            self.lines.append(f";WIDTH:{width:.2f}")
            self.feature = name

    def travel(self, x: float, y: float, f: int = 9000) -> None:
        if math.hypot(x - self.x, y - self.y) > 1e-4:
            self.lines.append(f"G0 X{x:.3f} Y{y:.3f} F{f}")
            self.x, self.y = x, y

    def extrude(self, x: float, y: float, f: int = 2400, width: float = WIDTH) -> None:
        dist = math.hypot(x - self.x, y - self.y)
        if dist <= 1e-4:
            return
        e = dist * (width * LAYER_H) / FILAMENT_AREA
        self.lines.append(f"G1 X{x:.3f} Y{y:.3f} E{e:.5f} F{f}")
        self.x, self.y = x, y

    def polyline(self, pts: list[tuple[float, float]], f: int = 2400, width: float = WIDTH, close: bool = False) -> None:
        if not pts:
            return
        self.travel(pts[0][0], pts[0][1])
        for px, py in pts[1:]:
            self.extrude(px, py, f=f, width=width)
        if close and len(pts) > 2:
            self.extrude(pts[0][0], pts[0][1], f=f, width=width)

    def rect_loop(self, x0: float, y0: float, x1: float, y1: float, f: int = 2400) -> None:
        if x1 - x0 < 0.2 or y1 - y0 < 0.2:
            return
        self.polyline([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], f=f, close=True)

    def fill_rect_lines(
        self,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        step: float,
        axis: str = "x",
        f: int = 3600,
    ) -> None:
        """Rectilinear back-and-forth infill inside [x0, x1] x [y0, y1]."""
        if x1 - x0 < 0.15 or y1 - y0 < 0.15:
            return
        flip = False
        if axis == "x":
            y = y0
            while y <= y1 + 1e-4:
                yy = min(y, y1)
                if not flip:
                    self.travel(x0, yy)
                    self.extrude(x1, yy, f=f)
                else:
                    self.travel(x1, yy)
                    self.extrude(x0, yy, f=f)
                flip = not flip
                y += step
            # Ensure final boundary line is always covered
            if yy < y1 - 0.1:
                self.travel(x0 if not flip else x1, y1)
                self.extrude(x1 if not flip else x0, y1, f=f)
        else:
            x = x0
            while x <= x1 + 1e-4:
                xx = min(x, x1)
                if not flip:
                    self.travel(xx, y0)
                    self.extrude(xx, y1, f=f)
                else:
                    self.travel(xx, y1)
                    self.extrude(xx, y0, f=f)
                flip = not flip
                x += step
            if xx < x1 - 0.1:
                self.travel(x1, y0 if not flip else y1)
                self.extrude(x1, y1 if not flip else y0, f=f)

    def fill_rect_diag(
        self,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        step: float,
        angle: int = 45,
        f: int = 4200,
    ) -> None:
        """45-degree or -45-degree sparse infill clipped to rectangle."""
        if x1 - x0 < 0.4 or y1 - y0 < 0.4:
            return
        diag_step = step * math.sqrt(2.0)
        flip = False
        if angle == 45:
            c_min = y0 - x1
            c_max = y1 - x0
            c = c_min + diag_step * 0.5
            while c < c_max:
                px0 = max(x0, y0 - c)
                px1 = min(x1, y1 - c)
                if px1 - px0 > 0.25:
                    p0 = (px0, px0 + c)
                    p1 = (px1, px1 + c)
                    if flip:
                        p0, p1 = p1, p0
                    self.travel(p0[0], p0[1])
                    self.extrude(p1[0], p1[1], f=f)
                    flip = not flip
                c += diag_step
        else:
            c_min = x0 + y0
            c_max = x1 + y1
            c = c_min + diag_step * 0.5
            while c < c_max:
                px0 = max(x0, c - y1)
                px1 = min(x1, c - y0)
                if px1 - px0 > 0.25:
                    p0 = (px0, c - px0)
                    p1 = (px1, c - px1)
                    if flip:
                        p0, p1 = p1, p0
                    self.travel(p0[0], p0[1])
                    self.extrude(p1[0], p1[1], f=f)
                    flip = not flip
                c += diag_step

    def prime_tower_layer(self, tool: int, purge: bool) -> None:
        self.lines.append("; CP TOOLCHANGE START")
        if tool != self.tool:
            self.lines.append(f"T{tool}")
            self.tool = tool
        self.feature = ""
        x0, y0, x1, y1 = PT_X0, PT_Y0, PT_X0 + PT_W, PT_Y0 + PT_H
        self.rect_loop(x0, y0, x1, y1, f=3000)
        if purge:
            self.fill_rect_lines(x0 + 0.38, y0 + 0.38, x1 - 0.38, y1 - 0.38, step=SOLID_STEP, axis="x", f=3200)
        else:
            self.fill_rect_lines(x0 + 0.42, y0 + 0.84, x1 - 0.42, y1 - 0.84, step=2.2, axis="x", f=3600)
        self.lines.append("; CP TOOLCHANGE END")

    def walls_and_rect(
        self,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        infill_kind: str,
        layer_idx: int,
        overhang_edge: str | None = None,
    ) -> None:
        """Print 2 perimeter loops (Outer wall + Inner wall) and chosen interior fill."""
        w = WIDTH
        ox0, oy0, ox1, oy1 = x0 + w / 2, y0 + w / 2, x1 - w / 2, y1 - w / 2
        if overhang_edge == "top":
            self.set_feature("Outer wall")
            self.polyline([(ox0, oy1), (ox0, oy0), (ox1, oy0), (ox1, oy1)], f=2200)
            self.set_feature("Overhang wall")
            self.extrude(ox0, oy1, f=1400)
        elif overhang_edge == "bottom":
            self.set_feature("Outer wall")
            self.polyline([(ox1, oy0), (ox1, oy1), (ox0, oy1), (ox0, oy0)], f=2200)
            self.set_feature("Overhang wall")
            self.extrude(ox1, oy0, f=1400)
        else:
            self.set_feature("Outer wall")
            self.rect_loop(ox0, oy0, ox1, oy1, f=2200)

        ix0, iy0, ix1, iy1 = ox0 + SOLID_STEP, oy0 + SOLID_STEP, ox1 - SOLID_STEP, oy1 - SOLID_STEP
        if ix1 - ix0 > 0.4 and iy1 - iy0 > 0.4:
            self.set_feature("Inner wall")
            self.rect_loop(ix0, iy0, ix1, iy1, f=2800)

        # Overlap fill slightly into inner wall for watertight solid faces
        fx0, fy0, fx1, fy1 = ix0 + 0.30, iy0 + 0.30, ix1 - 0.30, iy1 - 0.30
        if fx1 - fx0 < 0.2 or fy1 - fy0 < 0.2:
            return
        axis = "x" if layer_idx % 2 == 0 else "y"
        if infill_kind == "bottom":
            self.set_feature("Bottom surface")
            self.fill_rect_lines(fx0, fy0, fx1, fy1, step=SOLID_STEP, axis=axis, f=2600)
        elif infill_kind == "top":
            self.set_feature("Top surface")
            self.fill_rect_lines(fx0, fy0, fx1, fy1, step=SOLID_STEP, axis=axis, f=2400)
        elif infill_kind == "solid":
            self.set_feature("Internal solid infill")
            self.fill_rect_lines(fx0, fy0, fx1, fy1, step=SOLID_STEP, axis=axis, f=3400)
        elif infill_kind == "sparse":
            self.set_feature("Sparse infill")
            angle = 45 if layer_idx % 2 == 0 else -45
            self.fill_rect_diag(fx0 + 0.12, fy0 + 0.12, fx1 - 0.12, fy1 - 0.12, step=2.0, angle=angle, f=4200)

    def plus_emblem(self, cx: float, cy: float, arm: float, half_t: float, infill_kind: str, layer_idx: int) -> None:
        """Single-piece crisp '+' polygon (no internal wall seams)."""
        def plus_pts(a: float, t: float) -> list[tuple[float, float]]:
            return [
                (cx - t, cy - a), (cx + t, cy - a),
                (cx + t, cy - t), (cx + a, cy - t),
                (cx + a, cy + t), (cx + t, cy + t),
                (cx + t, cy + a), (cx - t, cy + a),
                (cx - t, cy + t), (cx - a, cy + t),
                (cx - a, cy - t), (cx - t, cy - t),
            ]

        ins1 = WIDTH / 2
        ins2 = ins1 + SOLID_STEP
        self.set_feature("Outer wall")
        self.polyline(plus_pts(arm - ins1, half_t - ins1), f=2000, close=True)
        self.set_feature("Inner wall")
        self.polyline(plus_pts(arm - ins2, half_t - ins2), f=2400, close=True)

        feat = "Top surface" if infill_kind == "top" else "Internal solid infill"
        self.set_feature(feat)
        pad = ins2 + 0.25
        axis = "x" if layer_idx % 2 == 0 else "y"
        self.fill_rect_lines(cx - arm + pad, cy - half_t + pad, cx + arm - pad, cy + half_t - pad, SOLID_STEP, axis=axis, f=2400)
        self.fill_rect_lines(cx - half_t + pad, cy - arm + pad, cx + half_t - pad, cy - half_t + pad, SOLID_STEP, axis=axis, f=2400)
        self.fill_rect_lines(cx - half_t + pad, cy + half_t - pad, cx + half_t - pad, cy + arm - pad, SOLID_STEP, axis=axis, f=2400)


def generate() -> str:
    g = GcodeWriter()
    total_layers = 48

    g.raw("; generated by Voxel Viewer sample generator (OrcaSlicer-compatible)")
    g.raw("; model: Multi-Colour Archway Calibration Block (28 x 28 x 9.6 mm)")
    g.raw(f"; filament_colour = {';'.join(COLORS)}")
    g.raw(f"; nozzle_diameter = {NOZZLE:.1f}")
    g.raw(f"; layer_height = {LAYER_H:.2f}")
    g.raw(f"; initial_layer_print_height = {LAYER_H:.2f}")
    g.raw("; printer_model = Generic Multi-Colour FFF")
    g.raw("; estimated printing time (normal mode) = 19m 24s")
    g.raw("G90 ; absolute positioning")
    g.raw("M83 ; relative extrusion")
    g.raw("T0")

    last_prime_layer = 45

    for k in range(total_layers):
        layer_num = k + 1
        z = round(layer_num * LAYER_H, 2)
        pct = min(99, round((k / total_layers) * 100))

        g.raw(";LAYER_CHANGE")
        g.raw(f";Z:{z:.2f}")
        g.raw(f";HEIGHT:{LAYER_H:.2f}")
        g.raw(f"M73 P{pct}")
        g.raw(f"G0 Z{z:.2f} F1200")
        g.z = z
        g.feature = ""

        if layer_num <= 10:
            main_tool = 0
        elif layer_num <= 14:
            main_tool = 1
        elif layer_num <= 24:
            main_tool = 0
        elif layer_num <= 30:
            main_tool = 1
        elif layer_num <= 33:
            main_tool = 2
        elif layer_num <= 36:
            main_tool = 1
        elif layer_num <= 44:
            main_tool = 2
        else:
            main_tool = 3

        if layer_num <= last_prime_layer:
            need_purge = (main_tool != g.tool) or (layer_num in (1, 2))
            g.prime_tower_layer(main_tool, purge=need_purge)
        elif main_tool != g.tool:
            g.raw(f"T{main_tool}")
            g.tool = main_tool

        # ---- Layers 1..4: Base Plinth (28 x 28 mm) ----
        if layer_num <= 4:
            half = 14.0
            if layer_num <= 2:
                inlay = 5.0
                g.set_feature("Outer wall")
                g.rect_loop(CX - half + WIDTH / 2, CY - half + WIDTH / 2, CX + half - WIDTH / 2, CY + half - WIDTH / 2, f=1800)
                g.set_feature("Inner wall")
                g.rect_loop(CX - half + WIDTH / 2 + SOLID_STEP, CY - half + WIDTH / 2 + SOLID_STEP,
                            CX + half - WIDTH / 2 - SOLID_STEP, CY + half - WIDTH / 2 - SOLID_STEP, f=2200)
                pad = WIDTH / 2 + SOLID_STEP + 0.25
                g.set_feature("Bottom surface")
                axis = "x" if k % 2 == 0 else "y"
                g.fill_rect_lines(CX - half + pad, CY - half + pad, CX + half - pad, CY - inlay - 0.1, SOLID_STEP, axis=axis, f=2200)
                g.fill_rect_lines(CX - half + pad, CY + inlay + 0.1, CX + half - pad, CY + half - pad, SOLID_STEP, axis=axis, f=2200)
                g.fill_rect_lines(CX - half + pad, CY - inlay, CX - inlay - 0.1, CY + inlay, SOLID_STEP, axis=axis, f=2200)
                g.fill_rect_lines(CX + inlay + 0.1, CY - inlay, CX + half - pad, CY + inlay, SOLID_STEP, axis=axis, f=2200)
                g.prime_tower_layer(1, purge=True)
                g.walls_and_rect(CX - inlay, CY - inlay, CX + inlay, CY + inlay, "bottom", k)
            else:
                g.walls_and_rect(CX - half, CY - half, CX + half, CY + half, "solid", k)

        # ---- Layers 5..21: Twin Pillars forming a central archway along X ----
        elif layer_num <= 21:
            half = 14.0
            if layer_num <= 17:
                gap = 5.2
                corbel = False
            else:
                step_in = layer_num - 17  # 1..4
                gap = 5.2 - step_in * 0.85  # 4.35, 3.50, 2.65, 1.80
                corbel = True

            g.walls_and_rect(
                CX - half, CY - half, CX + half, CY - gap,
                infill_kind="sparse",
                layer_idx=k,
                overhang_edge="top" if corbel else None,
            )
            g.walls_and_rect(
                CX - half, CY + gap, CX + half, CY + half,
                infill_kind="sparse",
                layer_idx=k,
                overhang_edge="bottom" if corbel else None,
            )

        # ---- Layer 22: Bridge spanning the archway + solid pillars ----
        elif layer_num == 22:
            half = 14.0
            gap = 1.8
            g.set_feature("Outer wall")
            g.rect_loop(CX - half + WIDTH / 2, CY - half + WIDTH / 2, CX + half - WIDTH / 2, CY + half - WIDTH / 2, f=2000)
            g.set_feature("Inner wall")
            g.rect_loop(CX - half + WIDTH / 2 + SOLID_STEP, CY - half + WIDTH / 2 + SOLID_STEP,
                        CX + half - WIDTH / 2 - SOLID_STEP, CY + half - WIDTH / 2 - SOLID_STEP, f=2400)
            pad = WIDTH / 2 + SOLID_STEP + 0.25
            g.set_feature("Bridge")
            g.fill_rect_lines(CX - half + pad, CY - gap - 0.6, CX + half - pad, CY + gap + 0.6, step=SOLID_STEP, axis="y", f=1600)
            g.set_feature("Internal solid infill")
            g.fill_rect_lines(CX - half + pad, CY - half + pad, CX + half - pad, CY - gap - 0.6, step=SOLID_STEP, axis="x", f=3200)
            g.fill_rect_lines(CX - half + pad, CY + gap + 0.6, CX + half - pad, CY + half - pad, step=SOLID_STEP, axis="x", f=3200)

        # ---- Layers 23..24: Full Deck (28 x 28 mm, top surface on exposed outer ledge) ----
        elif layer_num <= 24:
            half = 14.0
            tier2 = 10.0
            g.set_feature("Outer wall")
            g.rect_loop(CX - half + WIDTH / 2, CY - half + WIDTH / 2, CX + half - WIDTH / 2, CY + half - WIDTH / 2, f=2200)
            g.set_feature("Inner wall")
            g.rect_loop(CX - half + WIDTH / 2 + SOLID_STEP, CY - half + WIDTH / 2 + SOLID_STEP,
                        CX + half - WIDTH / 2 - SOLID_STEP, CY + half - WIDTH / 2 - SOLID_STEP, f=2600)
            pad = WIDTH / 2 + SOLID_STEP + 0.25
            axis = "x" if k % 2 == 0 else "y"
            g.set_feature("Top surface")
            g.fill_rect_lines(CX - half + pad, CY - half + pad, CX + half - pad, CY - tier2 + 0.2, SOLID_STEP, axis=axis, f=2400)
            g.fill_rect_lines(CX - half + pad, CY + tier2 - 0.2, CX + half - pad, CY + half - pad, SOLID_STEP, axis=axis, f=2400)
            g.fill_rect_lines(CX - half + pad, CY - tier2, CX - tier2 + 0.2, CY + tier2, SOLID_STEP, axis=axis, f=2400)
            g.fill_rect_lines(CX + tier2 - 0.2, CY - tier2, CX + half - pad, CY + tier2, SOLID_STEP, axis=axis, f=2400)
            g.set_feature("Internal solid infill")
            g.fill_rect_lines(CX - tier2 + 0.2, CY - tier2 + 0.2, CX + tier2 - 0.2, CY + tier2 - 0.2, SOLID_STEP, axis=axis, f=3200)

        # ---- Layers 25..36: Second Tier (20 x 20 mm) ----
        elif layer_num <= 36:
            half = 10.0
            crown = 6.0
            if layer_num <= 34:
                g.walls_and_rect(CX - half, CY - half, CX + half, CY + half, "sparse", k)
            else:
                g.set_feature("Outer wall")
                g.rect_loop(CX - half + WIDTH / 2, CY - half + WIDTH / 2, CX + half - WIDTH / 2, CY + half - WIDTH / 2, f=2200)
                g.set_feature("Inner wall")
                g.rect_loop(CX - half + WIDTH / 2 + SOLID_STEP, CY - half + WIDTH / 2 + SOLID_STEP,
                            CX + half - WIDTH / 2 - SOLID_STEP, CY + half - WIDTH / 2 - SOLID_STEP, f=2600)
                pad = WIDTH / 2 + SOLID_STEP + 0.25
                axis = "x" if k % 2 == 0 else "y"
                g.set_feature("Top surface")
                g.fill_rect_lines(CX - half + pad, CY - half + pad, CX + half - pad, CY - crown + 0.2, SOLID_STEP, axis=axis, f=2400)
                g.fill_rect_lines(CX - half + pad, CY + crown - 0.2, CX + half - pad, CY + half - pad, SOLID_STEP, axis=axis, f=2400)
                g.fill_rect_lines(CX - half + pad, CY - crown, CX - crown + 0.2, CY + crown, SOLID_STEP, axis=axis, f=2400)
                g.fill_rect_lines(CX + crown - 0.2, CY - crown, CX + half - pad, CY + crown, SOLID_STEP, axis=axis, f=2400)
                g.set_feature("Internal solid infill")
                g.fill_rect_lines(CX - crown + 0.2, CY - crown + 0.2, CX + crown - 0.2, CY + crown - 0.2, SOLID_STEP, axis=axis, f=3200)

        # ---- Layers 37..44: Amber Crown (12 x 12 mm) ----
        elif layer_num <= 44:
            half = 6.0
            kind = "sparse" if layer_num <= 42 else "top"
            g.walls_and_rect(CX - half, CY - half, CX + half, CY + half, kind, k)

        # ---- Layers 45..48: Crisp White Raised Plus Emblem ----
        else:
            kind = "solid" if layer_num <= 46 else "top"
            g.plus_emblem(CX, CY, arm=4.2, half_t=1.6, infill_kind=kind, layer_idx=k)

    g.raw("M73 P100")
    g.raw("G0 Z15.00 F1200")
    g.raw("M84 ; disable steppers")
    return "\n".join(g.lines) + "\n"


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    text = generate()
    OUT.write_text(text, encoding="utf-8")
    print(f"Wrote {OUT} ({len(text):,} bytes, {text.count(chr(10)):,} lines)")


if __name__ == "__main__":
    main()
