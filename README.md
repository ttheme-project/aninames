# aninames

A multilingual alias index for anime titles and characters. Type a title or a character name the way you know it — 後藤ひとり, gotou hitori, Hitori Gotoh, 고토 히토리, ぼざろ, 봇치 더 록, 孤独摇滚 — and get the work or the character.

aninames ships data files, not a service: a scheduled build takes every work and character from Bangumi, attaches what the other sources know about them, and writes one SQLite file per license layer; a small search library joins the layers on your machine. The same build also cuts the search keys into small static files, so a client can search without downloading the databases (see [Static index](#static-index)).

## Layers

Sources under different share-alike licenses cannot be merged into one database, so every built file holds one layer. Bangumi is the spine: only its works and characters become entities, an entity's id is its Bangumi id (`w/bangumi:247`, `c/bangumi:87968`), and the relations between works, a character's works and roles, popularity and the adult flag all come from it (VNDB may also flag a visual novel adult). The other sources only attach names, ids and tags to those entities, so `unlicensed`, which holds Bangumi, is always required and `core` and `kowiki` are optional. Bangumi has no entry for a franchise, so a copyright tag that means none of its works is an entity of its own (`w/danbooru:touhou`), and so is a series Wikidata knows and Danbooru has no tag for (`w/wikidata:Q325320`, 크로노; see [Franchises](#franchises)). A character Bangumi lacks is one of its own too when it is drawn enough (`c/danbooru:kamui_gakupo`; see [Casts](#casts)).

| Layer | File | License | Sources |
|---|---|---|---|
| `core` | `core.sqlite` | ODbL 1.0 (contents DbCL) | Wikidata (CC0), anime-offline-database (ODbL), VNDB (ODbL) |
| `kowiki` | `kowiki.sqlite` | CC BY-SA 4.0 | Korean Wikipedia article titles and redirects |
| `unlicensed` | `unlicensed.sqlite` | none stated by the sources | Bangumi Archive (the spine), AniDB titles (Anime-Lists mirror), Anissia, Danbooru, Fribb's anime-lists, the authority |

The `unlicensed` layer carries data whose sources state no license; redistributing it is at your own risk. A work or character only another source knows (a Danbooru tag, a VNDB character, an anime-offline-database special) is not in the index, unless a person added it to [the authority](authority/README.md): the works and characters people have asked for through an issue and agreed on, whichever source knows them.

Korean names generated from kana readings (national-standard and fan spellings) are marked `generated` and rank below sourced names.

## Franchises

`touhou` is not a work: it is a line of games, their books and the anime fans made of them. `vocaloid` is a program, its singers and the games they are in. 동방 프로젝트 and 보컬로이드 are the names of no one of those, so a copyright tag joins a work only when it means that work, and is otherwise an entity of its own with `nature: franchise` (or `software`, `group`, `organization`, when Wikidata says it is one).

- **Which tag is above which** is what Danbooru's tag implications say: `imperishable_night` implies `touhou`. Where they say nothing, a larger copyright is above a tag when a 95% lower bound puts it on 98% of the tag's posts (`project_diva_(series)` under `vocaloid`), when the tag's own qualifier names it and it is on four in five of them (`rolling_girl_(vocaloid)`; 46 of the 54 tags Danbooru places so named are under it), or when it is on nine in ten of them and the cast of a work with the tag comes from it (`persona_5:_dancing_star_night` under `persona_5`); the posts are counted in `data/copyrights.json.gz`.
- **What a tag with narrower tags means** is settled by the first of these that applies. Wikidata types the item with that tag as a series or franchise: itself (`pokemon`). That item has an id of a Bangumi work: that work. The tag calls itself a series: itself (`mario_(series)`). Else it is the work its name is the title of, if no narrower tag of another name has that work and it is the first or the best known under the tag (`mahou_shoujo_madoka_magica`); without one, itself (`gundam`).
- **A tag its franchise qualifies** (`dive!_(love_live!)`, a song), or someone in it (`reflect_(gawr_gura)`), joins a work of its name only when Bangumi's users label the work with that franchise or its title names it, or it would take the diving novel.
- **A name the franchise has too** says little for a narrower tag. `pokemon_horizons` is also written ポケットモンスター, the title of five works, so once its own name finds one of them it leaves those that are older and those another tag's own name finds.
- **A work goes under** every tag above its own, and under a franchise Wikidata says it is part of. A work with no tag goes under the narrowest one that names it (how often each names the right franchise for works that do have a tag):
  - the tag whose name of two words or more its title starts with, or whose Japanese name of eight letters or more it holds whole (100.0% of 3,308). A name all in katakana that no work of the tag is titled with is as often a phrase (「雲上のフェアリーテイル」), so it counts only as the whole title or when it is ten letters or more and set apart; one Danbooru's wiki writes with a qualifier (`スーパーヒーロー(ドラゴンボール)`) or that stops at "of" does not count. A name six other tags of its franchise begin with (「機動戦士ガンダム」) is the franchise's in any title longer than it;
  - the tag two thirds of its cast come from, when half the cast is known to come from somewhere or half its leads come from there (99.0% of 4,189);
  - else the tag above its nearest related work's (97.0% of 705; that work's own tag was right for 11.9% of them, so it takes a title that holds a name of it).
- **A narrower tag takes no stranger.** Its cast or a related work can point to a tag that began after the work, or to another number of the series: two of the three in a Gundam manga of 1988 are drawn most in `gundam_gquuuuuux`, of 2025. A work older than all of the tag's, or with another number in its title, goes to the tag above instead, unless its title holds a name of the tag or goes on past the franchise's name as a work of the tag does.
- **A relation passes nothing** between a work that ties three or more unrelated titles, such as a fan disc, a magazine or a crossover special, and one whose title is unlike its own, nor through a work whose title joins those of two others (`FAIRY TAIL×RAVE`).
- **An adult work with no tag** goes under a franchise whose tagged works are all for everyone only by a relation or by what Wikidata or a person says, so a parody a label or a title names stays off Pokémon's page.
- **What names only its franchise** settles which one that is, and leaves a narrower tag inside it standing: Wikidata's word that the work is part of a series (98.6% of 789), a title that starts with a name several tags share, which is taken for the broadest of them (42 of 42), and, when nothing else says anything, a label from three of Bangumi's users or more, and from half as many as its commonest has, that is a name of the franchise and that a 95% lower bound puts under it four times in five (99.4% of 479).
- **What only narrows** what the rest says, being too often wrong alone: Latin words inside a Japanese title (`初音ミク -Project DIVA- F`, but also `LOVE, LIVE, ALIVE`), and a related work's tag when the title holds a name of it that no broader tag has and no number follows (`おそ松さん 第2期`; within the right franchise, right for 94.8% of 796).
- **A series no tag stands for** (메달 오브 아너, 크로노) is an entity of its own too, `w/wikidata:<item>`, with the works Wikidata lists as its parts and the tags mostly made of them under it. One with the name of a tag, or three quarters of whose works are under one, is that tag, and the rest of its works go there. So is one that shares no work with the tag of its name when the tag has none (`hitman_(game)`), or only works titled like the series' (`wizardry` had joined one OVA): the tag then means the series.
- **Works no tag reaches** stay together as far as Bangumi's relations go, and VNDB's official ones: a sequel, a side story, or the same series when a word of the titles agrees.
- **What no rule finds** a person writes down, as `works` in `authority/works/<work>.toml`.
- **A character tag that implies another** (`racing_miku`, `hatsune_miku`) joins that character, unless a name only it has is another Bangumi character's, which then lists the first in its `lineage`. A name only such tags give (`smol_baelz`) is a synonym, never an official name.

A franchise takes the names of the Wikidata item with its tag, or of the series item of its name that has the most works under it; else, of the names Danbooru's wiki lists, the first that a title under it holds (ブルーアーカイブ, not ブルアカ). A search for its name finds it first, then its works.

## Casts

A cast is who people know a series by, and no one source says it. Bangumi says who leads the story, but a singer of Vocaloid has no story, and of the 219 ships of `kantai_collection` drawn a thousand times or more it calls one a lead. Danbooru says who is drawn, and holds characters Bangumi does not.

- **Who says so.** Four witnesses say what series a character tag is of: the posts it is drawn in, the cast a series' page on Danbooru's wiki lists, the series the character's own page links, and the tag's qualifier. The page's list agrees with the posts for 95.8% of 52,469 pairs, the page's first link for 97.4% of 24,492 and the qualifier for 99.3% of 11,370. The posts settle it when most carry one series; when they do not, the qualifier does; and only a tag nobody has counted yet is taken at the wiki's word, since a voice actor is linked from pages too.
- **Who is a stranger.** A name only one Bangumi character has is no proof: `yorick_(shiori_novella)` is not the Yorick of League of Legends. A tag that finds its name only outside its series joins nobody there when no witness backs it and one denies it, or when its name is one word and its qualifier nobody can place. A full name needs more: its page, its qualifier or two witnesses against it, or a series whose cast Bangumi knows and it is not in. Full names are heard together first: when three of a series, and a third of those that asked, lead to one work, that work is the series' whatever its title (`zero_no_tsukaima`). A work whose title holds the name of the series or of the character backs it too.
- **Who is in it.** A character is in the cast of its home and of every tag more than half its posts carry, by a 95% lower bound: 結月ゆかり is at home in `voiceroid`, and 77% of her posts are `vocaloid`'s too. A character of one song stays with the song: the girl of 稲葉曇's videos carries `vocaloid` on 39% of hers. Its home is the tag its posts are closest to by cosine that has a quarter of them and is, or is under, one most of them carry, so 歌愛ユキ is at home in `vocaloid` and not in the song that 24.8% of hers carry.
- **Who leads it.** A lead of a work with the tag that at least a third as many people collected as its best known one; for a franchise, of a work under it with a tenth. A lead of one tag leads those above and below it too when the character has a fiftieth of the posts of the best drawn one there. So does whoever more than half of whose posts carry the tag, a thousand or more of them, whatever the role. Neither makes leads of fewer than six in a tag that has none by the story; there, whoever has 15% of its posts leads it (どんちゃん and かっちゃん of `taiko_no_tatsujin`). In the series whose leads the story gives, 83% of those with 15% are leads.
- **Who Bangumi lacks.** Of 8,182 characters with 300 posts or more 17.6% reached no Bangumi character, among them 時雨 of `kantai_collection`, everyone in `omori` and most of `hololive_english`. A hundred posts is much for a small series and nothing for a large one, so a tag that is no costume of another and has a series is known by 100 posts, by 15% of its series' posts, or by 20 and a wiki page that ties the two. Below 100 it also needs a Japanese name when Bangumi has a cast for the series, or nobody could tell whether it is one of them. It is settled by the first of these that applies:
  - a full name of it is one Bangumi character's in a series on a tenth of its posts: that one (重音テト);
  - one character of the series is spelled just so in any language, however short, and has no tag yet: that one (W of `arknights`);
  - only one character of the series sounds like it, and has no tag yet: that one (`hinata_hideki`, 日向秀樹);
  - someone there is spelled so but has a tag, or is spelled much alike and has none: nobody, since it may be them;
  - else it is a character of its own, named by its tag and the first Japanese and Korean name Danbooru's wiki lists that is no line of a fan. Its costumes join it, and so do other sources' entries of its name in works of the series.

## Status

v0, built and searched locally.

Golden queries (`tests/golden.ts`) and the character tags of ttheme's palettes (`tests/ttheme.tsv`), `mise run eval`:

| Layers | Titles | Characters | Typos (not counted) | ttheme tags resolved (not counted) | Franchises (not counted) |
|---|---|---|---|---|---|
| unlicensed, core, kowiki | 15/15 | 14/14 | 9/9 | 174/174 | 329/331 |
| unlicensed, kowiki | 15/15 | 14/14 | 9/9 | 174/174 | 327/331 |
| unlicensed | 15/15 | 14/14 | 9/9 | 174/174 | 308/331 |

The last column searches 55 franchises by their Korean, Japanese and English names and asks whether works known to be in or out of them are (`tests/lineages.tsv`). Of the 514 Korean and Japanese names of the 282 tagged franchises with three works or more, 513 find that franchise first. Held against families it was not made from, one page has 97.1% of the anime in each of 773 franchises Shikimori names among its 6,500 best known, and 93.3% of the books in 413 of them; before franchises were entities, it had 81.6% and 89.2%.

Danbooru's posts say which works a character is drawn in. `data/copyrights.json.gz` counts them from a public copy of its post table, once, since Danbooru answers scripts with a Cloudflare challenge (`scripts/copyrights.py` writes it again; a tag renamed since is read under its current name): each character tag's posts and the copyright tags on a fifth of them. A character's home is the one of those with the highest cosine similarity, the narrowest work it is known by, once a lower bound puts one on half its posts, and those it puts on four fifths are its `copyrights`, where a crossover falls short; a cast also lists a character under them, by its role in the works that tag reaches. Without counts a character's home comes from the tags of its works. The same counts scope attaching: a tag looks for its name first among the works its copyrights carry, so `kaito_(vocaloid)`, `rosalina` and `lum` no longer need a name unique across Bangumi, a qualified tag those works do not hold no longer takes a one-word namesake elsewhere, and a costume tag follows its plain tag. Two tags whose counts share no copyright are two characters, so the smaller stays off the Bangumi entry the larger reached. A name of letters and digits (`HK416`, `U-511`, `M4 SOPMOD II`) is a name too, met within the tag's copyrights, or Bangumi-wide only by a tag with no qualifier. 62,420 of Danbooru's 155,160 character tags attach, 81.8% of their posts, and 17,709 more are or join characters of their own, with another 11.5%.

The same run checks pairs that must be one character (D.Va's Danbooru tag and her Bangumi entry, Kitagawa Yusuke's tag, Lucy's, Sailor Mercury's): all hold. The pairs that must stay two (a genderbent parody's Zenitsu and Giyu, Persona 5's Goemon) are no longer in the index: their works are not in Bangumi. It also reports the homes of the 200 characters of ttheme's commons (`tests/homes.tsv`, 35 of them beatmania IIDX version tags), not counted: 168 get the home ttheme gives them or list it among their `copyrights`, none another; the other 32 are IIDX version tags, which no character takes.

`mise run probe` searches a frozen sample of works and characters (`tests/probe.json`, 150 per popularity band) by forms of their own names and reports the share found first and the mean reciprocal rank, keeping names several entities share apart. With all layers, names no other entity carries are found first 97–100% of the time in Japanese, kana, Korean and romaji; romaji with one letter dropped 78–95%, with its first two letters swapped 87–98%; Korean initials (ㄱㅌ ㅎㅌㄹ) 64–92%; Korean typed on an English keyboard (rhxh glxhfl) 77–99%. A given name alone, or a name several characters share, is genuinely ambiguous and ranks by popularity; with its best known work's title a character is found first 99–100% of the time by its Japanese or Korean name and 86–94% by its given name in romaji, and 99–100% of a work's family that holds the query is in the first ten. It also searches Korean Wikipedia titles and redirects without the `kowiki` layer: spellings only Korean Wikipedia has are found first 22% (works) and 46% (characters) of the time, which is what that layer adds.

`mise run silver` hides the external ids that link characters across sources and measures how well names alone attach them to the same Bangumi character: 89.5% recall on 5,866 such pairs. Of the 4,915 pairs it counts as wrong, 4,770 put a Danbooru tag of a form (a costume, an alternate form, a collaboration version) on its base character, which the ids keep apart and the index means to join; without those it is 97.2% precision.

Works and characters flagged adult (Bangumi `nsfw`, or for a visual novel VNDB's when every official release is 18+; a character or a franchise when all its Bangumi works are, and one Bangumi lacks when all the works of its home are) are returned with `adult: true`; `search(query, { adult: false })` leaves them out.

Korean names: 15,424 characters carry a Korean name from a source (Wikidata, Korean Wikipedia cast lists, Danbooru, Bangumi), 7,084 of them from Korean Wikipedia alone. The rest get generated spellings (fan style preferred, national standard and loanword forms ranked lower).

A Korean Wikipedia article about a work reaches it through the article's Wikidata item. Wikidata is asked for the items with an anime, manga or visual novel catalog id, and also for those with a Korean Wikipedia article that have an IGDB or Steam id or are a video game series or media franchise. An item then joins a Bangumi work by a shared id. The Steam store pages Bangumi links to count as ids only when the item's year is within one of Bangumi's, since Bangumi sometimes links a remaster's page from the original. Otherwise an item joins by a Japanese title only one Bangumi work of its medium and year has. A VNDB game whose Japanese titles meet no Bangumi work of its year tries its main and official Latin titles, if it has a year itself; a Bangumi game counts there only with a year near it or by a title that is not a synonym, so a code name like `Project Polaris` takes nothing. A series with no catalog id joins what stands for the copyright tag of its name that holds the most of its parts, keeping its labels but not its aliases, which often list its parts: `태고의 달인` finds `taiko_no_tatsujin`. Every item with a Danbooru tag is asked for too, and joins what stands for that tag.

Built: 122,542 works and 213,713 characters of Bangumi's, 2,040 copyright tags no work stands for, 423 of them franchises, and 60 series of Wikidata's; 13,880 works are under a broader tag. Two builds from the same stage write the same rows, and an entity's id is its Bangumi id, its tag or its Wikidata item, so a week's new data never moves an id Bangumi keeps. Sizes: `unlicensed.sqlite` 744 MB, `core.sqlite` 330 MB, `kowiki.sqlite` 22 MB. `mise run pack` writes `dist/release`: the databases zstd-compressed and `NOTICE.md` (each layer's sources and terms, with the day the data is from for a source that can be older than the build: `danbooru: unstated (Danbooru API), data of 2026-10-03`); `mise run audit` adds `stats.json`, the row counts the next release is compared with and the day each such source's data is from.

## Releases

`.github/workflows/release.yml` refreshes the sources, builds, packs and chunks every Sunday (and on demand), audits what it built (`eval`, then `mise run audit`: file hashes, row counts against the previous release's `stats.json`, frozen ids, and this client and the published one reading the new files), and only then publishes the files as a `data-<date>` release, keeping the four latest, and deploys `dist/site` to GitHub Pages as the static index. A run that fails before that publishes nothing and the last good site stays live. A source that does not answer does not fail it while its last parse is kept: the run warns, and the source stays as old as it is, so the next run asks it again. The release notes say the day the data of Danbooru, Wikidata, Bangumi and Anissia is from, and the audit warns once it is two weeks behind the build. The latest release is always at `https://github.com/ttheme-project/aninames/releases/latest/download/<file>`; ttheme searches the static index through the client.

A release keeps what each source was parsed into (`<source>.jsonl.zst`) and `kept.json`, which says when it was fetched, by which parser and, where the server gives one, of which version. The next release starts from them: on demand it fetches only what is a week old, and every Sunday it asks every source again. Korean Wikipedia, 1.4 GB that change once a month, is asked by ETag and neither sent nor parsed again until they do. A parser is a source's module and all it imports, so an edit to either parses anew, and a question to Danbooru or Wikidata that was edited is asked anew. The raw answers of Danbooru, Wikidata and Anissia, which take minutes to ask for, are kept too, for a new parser to read. `mise run pull` brings the same files here, so a build here starts from what the live one was built from, with no account at Danbooru.

`.github/workflows/publish.yml` publishes the client to npm with trusted publishing when `package.json`'s version is one npm does not have.

## Static index

`https://names.ttheme.dev/` serves each layer's search keys and entity rows as sorted, gzip'd JSON files, so a search fetches only the few files its query needs instead of the databases. `mise run chunk` writes it to `dist/site`:

| Path | Holds |
|---|---|
| `authority.json` | the works and characters of [the authority](authority/README.md), with where their pictures are, and after them each work's other leads with their tag and Japanese name; the npm package's copy holds only what people wrote |
| `manifest.json` | the format number, the build time, the generation, the size the files were cut at and, for every layer and table, each file's first key |
| `<generation>/<layer>/<table>/<n>.json.gz` | about 16 KB of rows sorted by key (8 KB for `entity`), kept as columns with front-coded keys; the generation is a hash of every file, so a build never reuses a path |
| `NOTICE.md`, `index.html` | each layer's sources and terms, and the day a source's data is from when that can be older than the build |

The key tables are `flat` (folded names), `latin` (romaji keys), `sound` (sound keys across kana, Hangul and romaji), `part` (name tokens), `initial` (Korean initials), `tail` (the folded names read backwards, so a name is also found by its end) and `kin` (the names of every work that has a family, keyed by the family's number); beside them `tag` keys the entities by their Danbooru tags, `home` keys characters by the copyright tag they come from (only in `unlicensed`), and `entity` holds what a card shows. `src/client/format.ts` reads every row and refuses one it does not recognise. Layers stay in separate files: the only values a file carries from other layers are derived numbers and flags (popularity, family standing, adult, which layers know the entity).

On the 11-11 build cut at 16 KB: 40,346 files, 170.1 MB gzip'd, a manifest of 190 KB gzip'd.

One engine ranks (`src/client/engine.ts`), over the files in the client and over SQLite here, and what it ranks by is in the key rows of the first round: popularity, and the family, so that `hitori bocchi the rock` is read as a character of a work without reading any `entity` row; those are read only to show the cards, and in that same round the names of the family's works (`kin`), so that a franchise's works are lifted together wherever their names hold the query. `mise run compare` searches the probe sample (5,299 queries) both ways: the files find the entity first 89% of the time (4,727), SQLite 89% (4,722), and 99% of a work's family that holds the query is in the first ten either way. The two differ only in the candidates of a typo (FTS trigrams in SQLite; in the files the names around the query's position in `flat` and, read backwards, in `tail`) and in how far a prefix scan reads. Typos are looked for only when nothing matches the query as typed, and a query in Han or kana also finds the names that end with it (ひとり finds 後藤ひとり).

Against the 0.8 client on the same files (4,646 queries of the forms a name alone is asked by, 633 of a character's name with a work's title): 25 files for 40 and 255 KB for 344 per cold query on average, results after one round for 83% of the queries (37%), the entity first 4,095 times for 3,616 (466 for 2 of the 505 names with their first two letters swapped) and 618 for 555 of the names with a title, and as much of a work's family in the first ten (99.5% for 99.6%). What is still wrong is in [the roadmap](ROADMAP.md).

The client is `@kecan0406/aninames` (`src/client/`), plain TypeScript for Node 22 and Bun that depends only on `es-hangul`:

```ts
import { cachedSource, httpSource, Names } from '@kecan0406/aninames'

const source = cachedSource(httpSource('https://names.ttheme.dev'), `${cacheDir}/aninames`)
const names = new Names(source, { layers: ['unlicensed', 'kowiki'] })
const [first] = await names.search('봇치', { limit: 10, signal })
const works = await names.lookup(first?.works ?? [])
```

`layers` picks the optional layers (`core`, `kowiki`); `unlicensed`, which holds the Bangumi spine, is always read. `search` returns `Found` cards (`id`, `kind`, `label`, the preferred name in Japanese, else English, romaji or Korean, `names` with their `lang` and `kind`, one per language marked `preferred`, `danbooru` tags, those naming the work itself first, then most posts first, `works`, `refs`, `home`, the copyright tag a character comes from, `copyrights`, the other copyright tags more than half its posts carry, `lineage`, the broader tags a work or a character is under, nearest first, `origin`, the countries a work comes from, `year`, `medium` and `genres`, `nature`, what a card that is no single work is, `family`, `score`, `match`, how the query met the name: `name` for a whole name, `part` for one word of it, `prefix`, `sound`, `typo` or `family`, and `adult`); `search(query, { kind, limit, adult: false })` narrows it, `lookup(ids)` returns the cards of given ids in one round, and `tagged(tag, { kind, adult })` the cards of the entities that carry a Danbooru tag, that `family` or that `lineage`, what the tag means first, then most posts, whatever its case, punctuation or qualifier (`soul-eater`, `soul_eater` and `soul_eater_(series)` find the same works); `prefix: true` also finds the tags that start with it. `cast(tag, { adult, prefix, limit })` returns the characters whose home or `copyrights` hold that tag as `Member` cards, a `Found` with its `role` there (`lead`, `support` or `minor`, minor when none of its works reach the tag and few draw it; see [Casts](#casts)): its leads, then its supporting cast, then the rest, each most posts first. `cachedSource` keeps the files it fetched forever (a build never reuses a path), revalidates the manifest with its ETag or Last-Modified once a day (`maxAge`), answers from the cache when offline, refetches the manifest when the site has moved on to a new build, and deletes the generations a new manifest no longer names. `fileSource(dir)` reads a local `dist/site`.

## Pictures

`@kecan0406/aninames/pictures` turns a work's ids into its key art and a character's into a picture when you ask, with your own keys. The index holds ids and never a picture's address, since AniList's and TMDB's terms forbid storing their data, so a picture always comes from its source's servers.

```ts
import { keyArtOf, picksOf } from '@kecan0406/aninames/pictures'

const works = await names.tagged('lumen_song', { kind: 'work' })
const art = await keyArtOf([picksOf(works)], { tmdb: TMDB_TOKEN }, { tries: 1, timeout: 3000 })
```

It tries TMDB, an AniList banner, Steam and IGDB, then a visual novel's widest VNDB screenshot, else its VNDB cover, marked `cover`, taking no picture VNDB rates explicit (an explicit VNDB cover also keeps the Bangumi cover away), then a Bangumi cover, also marked `cover`. A source with no key is skipped; Bangumi answers an adult work's cover only with a key (`bangumi`, an access token).

## Development

```sh
mise run pull     # take the sources as the last release parsed them, into .cache/stage
mise run refresh  # or fetch and parse those a week old, or whose parser changed (--all asks for newer ones)
mise run build    # write dist/core.sqlite, dist/kowiki.sqlite, dist/unlicensed.sqlite
mise run search 고토 히토리
mise run eval     # golden queries and the ttheme cast
mise run probe    # search popular to long-tail entities by forms of their names
mise run silver   # measure character merging against hidden cross-source ids
mise run why danbooru character      # why entries reach no Bangumi entity, by the step that stopped them
mise run why danbooru:kasane_teto    # one entry's trace: its names or titles, what holds them, each step
mise run attach-diff HEAD            # what reaches another Bangumi entity than at a revision, linking only
mise run han      # rebuild src/han.txt, the Han variants a merge folds
mise run chunk    # write the static index to dist/site
mise run compare  # search the probe sample with SQLite and with the client over dist/site
mise run audit    # check a built dist/ before anything is published
mise run lib      # compile the client into lib/ for the npm package
```

Attaching records why it stopped where it did, as one reason per entry: for a work `no-title` (no title it can be matched by), `title-absent` (no Bangumi work has any of its titles), `year-off` (none of that year), `ambiguous` (two of that year), `sibling` (another entry of its source has that title too), `split` (its titles name two works) or `unvouched` (a Latin title with no year or official title behind it); for a character `no-key` (no name it can be matched by), `work-absent` (neither its name nor its works are in Bangumi), `name-absent` (its works are, its name is not), `out-of-scope` (the name belongs to characters of other works), `filtered` (only a one-word name, which a qualified tag may not take Bangumi-wide), `ambiguous` (several characters in reach) or `apart` (its copyrights share none with the character it reached); `refused` for either when the join would merge two Bangumi entries. `why` counts them per source and kind, heaviest first by posts or votes; `attach-diff` links a revision (`git archive`) and the working tree on the same stage in about a minute and lists what was gained, lost or moved with the reason on the side that missed. Both take `--top n` and `--json`.

What to improve next, with what was measured, is in [ROADMAP.md](ROADMAP.md).

Code is MIT-licensed (see `LICENSE`); the data files carry the licenses above. `src/han.txt` derives from Unicode's Unihan database (Unicode License v3) and OpenCC's `JPShinjitaiCharacters.txt` (Apache 2.0), whose terms are in `LICENSES/`.
