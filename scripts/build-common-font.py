"""Build compact poster fonts from the bundled OFL typeface."""

from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont


def common_codepoints(last_lead):
    codepoints = set()
    for lead in range(0xA1, last_lead + 1):
        for trail in range(0xA1, 0xFF):
            pair = bytes([lead, trail]).decode("gb2312", errors="ignore")
            codepoints.update(map(ord, pair))

    # Include Latin and other alphabets, scientific symbols, and CJK punctuation.
    for start, end in (
        (0x20, 0x24FF),
        (0x2500, 0x27FF),
        (0x2E80, 0x33FF),
        (0xFE00, 0xFEFF),
        (0xFF00, 0xFFEF),
    ):
        codepoints.update(range(start, end + 1))
    return codepoints


def build(filename, family, last_lead):
    assets = Path(__file__).resolve().parents[1] / "assets"
    options = subset.Options()
    options.hinting = False
    font = TTFont(assets / "poster.ttf")
    builder = subset.Subsetter(options)
    builder.populate(unicodes=common_codepoints(last_lead))
    builder.subset(font)

    # Keep the source copyright and license, but distinguish this smaller face.
    names = {
        1: family,
        2: "Regular",
        3: f"{family} Regular",
        4: f"{family} Regular",
        6: f"{family.replace(' ', '')}-Regular",
        16: family,
        17: "Regular",
    }
    for record in font["name"].names:
        if record.nameID in names:
            record.string = names[record.nameID]

    font.save(assets / filename)


if __name__ == "__main__":
    build("poster-common.ttf", "Seminar Serif Common", 0xF7)
    # GB 2312 level one ends at lead byte 0xD7. Both fonts keep the science symbols.
    build("poster-mobile.ttf", "Seminar Serif Mobile", 0xD7)
