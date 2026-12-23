"""Write data/copyrights.json.gz: each Danbooru character tag's posts, the copyright tags on a fifth of them, those tags'
posts, and the larger copyright tags on nine in ten posts of a copyright tag.

Danbooru's own related-tag endpoint answers scripts with a Cloudflare challenge, so this counts a public copy of its
post table once and the build reads the result. Run it again by hand when a newer copy is worth the difference:

    uv run --no-project --with duckdb python scripts/copyrights.py
"""

import gzip
import json
import tempfile
from pathlib import Path

import duckdb

POSTS = "https://huggingface.co/datasets/nyanko-devs/danbooru2026/resolve/main/metadata/posts-snapshot.parquet"
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / ".cache" / "raw" / "danbooru"
OUT = ROOT / "data" / "copyrights.json.gz"
SHARE = 0.2
WITHIN = 0.9
LEAST = 10

PAIRS = """SELECT a.tag, b.tag, count(*) AS n FROM {0} a JOIN {1} b USING (id)
WHERE a.tag <> b.tag GROUP BY 1, 2 ORDER BY 1, 3 DESC, 2"""


def shares(pairs: list[tuple[str, str, int]], posts: dict[str, int], share: float) -> dict[str, list]:
    held: dict[str, list] = {}
    for tag, work, count in pairs:
        if count >= share * posts[tag]:
            held.setdefault(tag, [posts[tag], []])[1].append([work, count])
    return held


def main() -> None:
    with tempfile.TemporaryDirectory() as temp:
        db = duckdb.connect()
        db.execute("INSTALL httpfs; LOAD httpfs;")
        db.execute(f"SET temp_directory='{temp}'")
        db.execute(
            f"""CREATE TABLE posts AS SELECT id, tag_string_character AS characters, tag_string_copyright AS copyrights
            FROM read_parquet('{POSTS}') WHERE NOT is_deleted"""
        )
        db.execute(
            "CREATE TABLE tagged AS SELECT id, unnest(string_split(characters || ' ' || copyrights, ' ')) AS tag FROM posts"
        )
        db.execute(
            """CREATE TABLE works AS SELECT * FROM (SELECT id, unnest(string_split(copyrights, ' ')) AS tag FROM posts)
            WHERE tag NOT IN ('', 'original')"""
        )
        for table, names in (("drawn", "tags"), ("owned", "works")):
            db.execute(
                f"""CREATE TABLE {table} AS SELECT id, tag FROM tagged
                JOIN read_json_auto('{RAW / f'{names}.json'}') ON tag = name WHERE name <> 'original'"""
            )
        drawn = dict(db.execute("SELECT tag, count(*) FROM drawn GROUP BY tag").fetchall())
        sizes = dict(db.execute("SELECT tag, count(*) FROM owned GROUP BY tag").fetchall())
        characters = shares(db.execute(PAIRS.format("drawn", "owned")).fetchall(), drawn, SHARE)
        every = dict(db.execute("SELECT tag, count(*) FROM works GROUP BY tag HAVING count(*) >= ?", [LEAST]).fetchall())
        nested = [
            pair
            for pair in db.execute(PAIRS.format("works", "works")).fetchall()
            if pair[0] in every and every.get(pair[1], 0) > every[pair[0]]
        ]
        within = shares(nested, every, WITHIN)
    used = {work for _, works in characters.values() for work, _ in works}
    out = {"copyrights": {work: sizes[work] for work in used}, "characters": characters, "within": within}
    OUT.parent.mkdir(exist_ok=True)
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    with gzip.GzipFile(OUT, "wb", mtime=0) as file:
        file.write(text.encode())
    print(
        f"{len(characters)} characters, {len(used)} copyrights, {len(within)} within another, {OUT.stat().st_size} bytes"
    )


if __name__ == "__main__":
    main()
