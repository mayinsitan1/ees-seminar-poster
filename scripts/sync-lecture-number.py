"""Update the suggested lecture number from public SYSU announcements."""

from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
from unicodedata import normalize
from urllib.parse import urlparse


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "assets" / "lecture-number.json"
ALBUM = (
    "https://mp.weixin.qq.com/mp/appmsgalbum"
    "?__biz=MzU2NTkyNzQ2Mg==&action=getalbum&album_id=2141251254260400130"
)
NEWS = "https://www.sysu.edu.cn/news/yxdt1"
DIGITS = {char: value for value, char in enumerate("零一二三四五六七八九")}
DIGITS.update({"〇": 0, "两": 2})
UNITS = {"十": 10, "百": 100, "千": 1000}
LECTURE = re.compile(
    r"^生态与进化系列讲座[^：:]{0,18}?第\s*([0-9零〇一二两三四五六七八九十百千]+)\s*[讲期]"
)


def read_number(text):
    if text.isascii():
        return int(text)
    if all(char in DIGITS for char in text):
        return int("".join(str(DIGITS[char]) for char in text))
    total = digit = 0
    for char in text:
        if char in UNITS:
            total += (digit or 1) * UNITS[char]
            digit = 0
        else:
            digit = DIGITS[char]
    return total + digit


class Announcements(HTMLParser):
    def __init__(self, url):
        super().__init__()
        self.items = []
        self.pages = []
        self.feed_url = url

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        title = attrs.get("data-title") or attrs.get("title") or ""
        href = attrs.get("data-link") or attrs.get("href") or ""
        archive = re.fullmatch(r"yxdt1/(\d+)\.htm", href)
        if archive:
            self.pages.append(int(archive[1]))
        match = LECTURE.match(normalize("NFKC", title.strip()))
        if not match:
            return
        article = urlparse(href)
        if article.netloc != "mp.weixin.qq.com" or not (
            article.path == "/s" or article.path.startswith("/s/")
        ):
            return
        try:
            number = read_number(match[1])
        except (ValueError, KeyError):
            return
        if 1 <= number < 9999:
            self.items.append({
                "latest": number,
                "url": article._replace(scheme="https").geturl(),
                "source": self.feed_url,
            })


def read_page(url):
    try:
        result = subprocess.run(
            ["curl", "--fail", "--silent", "--show-error", "--location",
             "--compressed", "--max-time", "15", url],
            check=True, capture_output=True, text=True, encoding="utf-8",
        )
    except subprocess.CalledProcessError:
        print(f"Could not fetch {url}")
        return Announcements(url)
    feed = Announcements(url)
    feed.feed(result.stdout)
    return feed


def main():
    with ThreadPoolExecutor(max_workers=4) as pool:
        album, news = pool.map(read_page, (ALBUM, f"{NEWS}.htm"))
        latest_archive = max(news.pages, default=0)
        # The current feed rolls over frequently, so also check recent archive pages.
        archive_urls = [
            f"{NEWS}/{page}.htm"
            for page in range(latest_archive, max(0, latest_archive - 6), -1)
        ]
        archives = list(pool.map(read_page, archive_urls))

    previous = json.loads(DATA.read_text(encoding="utf-8")) if DATA.exists() else None
    candidates = [item for feed in [album, news, *archives] for item in feed.items]
    if not candidates:
        raise SystemExit("No numbered lectures found in the public sources")
    latest = max(candidates, key=lambda item: item["latest"])
    if previous and previous["latest"] >= latest["latest"]:
        print(f"Keeping lecture {previous['latest']} as the latest known announcement.")
        return
    DATA.write_text(json.dumps(latest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Found lecture {latest['latest']} at {latest['source']}.")


if __name__ == "__main__":
    main()
