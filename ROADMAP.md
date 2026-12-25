# Roadmap

What to improve next, each with what was seen or measured when it came up (2026-11-02, UTC). Since 2026-11-01 Bangumi is the spine: its works and characters are the entities, but for franchises and the well drawn characters it lacks (2026-12-23), and only its data gives structure; every other source attaches names, ids and tags. The first group fixes what a consumer shows; the rest guard against regressions and cost. Effort is a rough guess: small, medium or large.

## What a consumer shows

### 2. Given-name tails

A given name alone still lists every Bangumi namesake: `エミリア` returns Re:Zero's Emilia first and nine other Emilias after her, most of them eroge heroines. Keeping only characters with at least 20 Bangumi collects (11,259 of 213,713) cut that list from 10 to 5 with the same first hit on 15 such queries. ttheme shows no such list today: its work-scoped search asks for 50 characters and filters them by the work, so a floor would risk more than it saves. Left until a consumer shows the tail.

- Effort: small to medium.

### 3. Plain tags that take a namesake

A tag with no qualifier still takes a one-word namesake anywhere in Bangumi when the works its copyright reaches hold no such character, because that keeps `wario`, `wooloo` and `poring`; it also keeps `dark_sakura` on キングダム's 黒桜. Qualified tags lost this on 2026-11-02 (about 450, most of them wrong, a few right like `vergilius_(project_moon)`).

- Effort: small to medium.

### 4. Tags that join two people

`son_gohan` and `grandpa_gohan` both attach to Bangumi's one 孫悟飯: the second tag's Japanese name is 孫悟飯 with a qualifier, and no count sets them apart since both are `dragon_ball`. Wikidata's two items join the same way, so `Grandpa Gohan` can read as a name of the wrong person. Two items of one source on one Bangumi entry are a signal nothing uses yet: 51 characters and 461 works have two or more Wikidata items (2026-11-02), some rightly (All Might and Toshinori Yagi), some not (八神コウ with Aoba Suzukaze, 中須かすみ with Toshiaki Kasuga).

- Effort: small to medium.

### 5. One preferred name per language

Each layer marks its best name per entity and language with its rank among every layer's best (`names.pref`); the client marks it `preferred` and labels by it. Of a hand-corrected table of ttheme's 41 names, 18 match. A two-word tag's words now beat other sources, which fixes most of them and gives `Yor Briar` over `Yor Forger`. "Case Closed" is the official English title of 名探偵コナン in both Wikidata and AniDB, and "Detective Conan" a synonym in both, so no rule that follows the sources picks it.

- Effort: small to medium.

### 6. Search ranking

Popularity is Bangumi's alone since the spine, so namesakes reorder: `sakura` puts 間桐桜 before 木之本桜 and `hina` 天野陽菜 before 空崎ヒナ, whom Danbooru draws far more. Averaging Bangumi's and Danbooru's log scales where both exist was tried on 2026-11-02: first hits rose by 17 of 4,617 probe queries (paired randomization test p = 0.12, MRR p = 0.20) and ttheme's Japanese queries from 154 to 158 of 162, and `사쿠라` fell to 佐倉杏子, so it was left out. `attack on titan` finds the entry Wikidata and AniDB gave that name (Season 3's), not the first season.

- Effort: small to medium.

## Guards

### 7. Floors in the audit follow the data

`mise run eval` reports, without counting them, which of ttheme's tags resolve (`tests/ttheme.tsv`, 139 of 139) and the homes of ttheme's commons (`tests/homes.tsv`, 168 right and none wrong). `mise run audit` holds the floors a release must clear: 95% of the tags, 130 right homes and at most 5 wrong, the leads of 20 casts (`tests/leads.tsv`) and 88% of the probe sample found first (90.1% on 2026-12-11, with the forms of a name and a work's title, which are nearly always found, in the sample). They are set just under today's figures, so a source's own drift may trip them; raise or lower them when one does, with what changed in the commit. `tests/probe.json` was redrawn for the Bangumi ids, so probe figures before 2026-11-01 are on another sample.

- Effort: small each time.

## What a search costs

### 8. A deploy empties every client's cache

Chunk files are named by their contents and a client keeps them forever, yet none of the 15,483 files of the 11-03 site was still named by the 11-10 one, so every weekly deploy starts every cache cold. A cold search against the live site took about a second on 2026-11-11 (median of ten queries, 10 to 89 files in one to three rounds), nearly all of it the network: the same searches take 19 ms from local files. Measured on 2026-11-11 by cutting three releases again:

- 11-07 to 11-10, the same Bangumi dump: 99.9% of the key rows are the same, numbers included, but only 35% of the files are (5,398 of 15,527), nearly all of them `entity` files, because a cut that moves when a row comes or goes moves every later cut of its table. Cuts placed by the key alone could keep 71%.
- 11-03 to 11-07, a new dump, which is what a week is: 838 entities came and 15 went, so 69% of the kept ones changed number, and 11% of the key rows changed their popularity or standing. With numbers and cuts that never move, 4 of the 7,382 key files could survive and 2,093 of the 8,111 `entity` files.

So neither stable entity numbers nor stable cuts are worth their cost while a key row carries its entity's popularity. Taking it out is not enough either: over the same week, key rows without popularity are 99.85% the same, and with numbers and cuts that never move 10% of the key files of about 1,000 rows could survive, 49% at 250 rows a file and 72% at 100; without the adult and layer flags too, 17%, 57% and 77%. That is format 2, four times the files, a manifest in two levels and the popularity read from elsewhere, for half the key files of a client that repeats its searches. Left; what a cold search reads was cut instead (9).

- Effort: large.

### 9. What a search still gets wrong

Since 0.9 (2026-11-11) a search ranks from the key rows of its first round (each carries its entity's family) and reads `entity` rows only to show cards, and one engine ranks over the files and over SQLite. Each of the limits written here then was checked the same day against the queries that showed it; three were not what they were said to be.

- A family's work whose name holds the query in its middle (`新世紀エヴァンゲリオン劇場版 Air/まごころを、君に` for `エヴァンゲリオン`, a compilation film for its series in Korean) was no longer lifted, because the first round holds names only of the works the query found: 18 of the 30 family works lost on the probe sample. Seven more were lost to the ending lookup being kept to Han and kana, two of those to a rule that skipped it for a query with a space, and five were only another ten of a family with more than nine. Fixed in 0.9.1 by the `kin` table, read in the round that fetches the cards: 99.5% of a family that holds the query is in the first ten (99.6% with 0.8, 96.6% with 0.9.0), for 1.4 files and 14 KB more per search and no round more.
- A two-word name with a typo was read as a name and a work's title (4 of 186, not 5): not because typos are looked for only when nothing matches, but because that reading took any evidence at full score, a title that only starts with the word (`Yagam` for `Yagami Yuu…`) or sounds like it, among hundreds of people of that given name. Since 0.9.1 such a loose reading stays below a name one letter from the whole query, and a reading of either kind stays below a name that matches the whole query instead of being hidden by it. One of the four is left, a coincidence no rule separates: `Aoki ouji`, where a character named Aoki is in a film with 王子 in its title.
- A Japanese given name with a title was never the limit it was said to be: `ひとり ぼっち・ざ・ろっく!` finds 後藤ひとり through the names Bangumi writes with a space. What differed was `ひとり ぼっち`, which is the whole name of 一里ぼっち, and 0.9.0 hid the other reading; 0.9.1 lists it below.
- A typo that itself matches another name is not looked up as a typo: 8 of the 395 names with a middle letter dropped (`Shala` sounds like サラ, `Spadam` starts スパーダモン). This one is a choice: looking whenever no whole name matches costs a search as it is typed 37% more KB a keystroke.
- A name that ends with a query of several Latin or Hangul words (`no hana` for `Aku no Hana`) is not found, unless its family lifts it; an ending lookup for every script, in every part of a query, was measured at 57 KB a search.
- `Index` works out every entity's number, popularity and family when it opens: 1.6 s on the 11-03 build, about 4 s when the files are not in the system's cache, which is what `mise run search` waits. Storing them at build would not serve an index opened on fewer layers, whose flags and bonuses differ; keeping what was worked out beside the files, by the layers and their modification times, would.
- The family numbers cost 22 MB and `kin` 5 MB of the 168 MB site. Numbering families from the most used would save about a quarter of the 22 (measured on `unlicensed/flat`: 21.7 MB to 20.7), and the number would no longer be an entity's.

- Effort: small to medium each.

## What the keys leave out

### 10. Titles in another Han form, and qualifiers inside qualifiers

Measured on 2026-12-04 on the 11-03 stage:

- Only the keys that attach works and characters to Bangumi fold Han variants. A copyright tag's title keys (`titleName`) do not, so 212 of the tags' 10,822 Japanese titles meet a Bangumi title only once folded. Most are Chinese titles (艦隊收藏, 寶可夢, 崩壞). Folding them would give some tags more works to choose from, so it needs a rebuild compared tag by tag before it goes in.
- `qualifiers()` takes the first `(` to the first `)`. So 1,130 of 4.27 million names keep a stray `)` in the base they are also listed under. 1,087 of them are Danbooru's, 519 of its 168,213 tags, mostly artists' own characters: `douki-chan_(yomu_(sgt_epper))` is listed as `douki-chan)` with the cut qualifier `yomu_(sgt_epper`. Keys drop the bracket, so search finds them as before. What is wrong is the name a card shows and the qualifier. In the samples that qualifier names an artist, which matches no work title whether cut or whole.
- Effort: small each, plus a rebuild and an eval and probe comparison.

### 11. Korean titles of works Wikidata does not join

On 2026-12-11, 777 Korean Wikipedia articles were found whose Wikidata item had no catalog id while Bangumi had a work of that name, so the live site did not find them by their Korean title. After Wikidata was also asked for Korean-linked games, series and franchises, 570 of them are found. What is left:

- 101 games whose item has a Japanese title while Bangumi holds the work under its English one (`StarCraft II: Wings of Liberty`, Medal of Honor), and 22 whose item has no Japanese title. Joining by a Latin title of two words or more, with the medium and year, would reach most of them. Latin titles are where wrong joins come from, so that needs the same check by hand.
- About 60 Western cartoons, novels, webtoons and films (Happy Tree Friends, 곰돌이 푸, 닌자 거북이) whose items carry no catalog id and are not series.
- Effort: small to medium.

### 12. What the franchises leave out

Since 2026-12-23 a franchise is an entity of its own and every work under it says so (README, Franchises). The same day the rules were held against families they were not made from: Shikimori's franchises of the 6,500 best known anime, VNDB's relations and Wikidata's series. What was seen and left:

- **Makers are no lineage.** `type-moon`, `key_(company)`, `mihoyo` and `studio_ghibli` have a tag and no works, and 타입문 finds nothing. Danbooru dropped the implications, and a maker is not what a work is part of. Bangumi's infobox names the maker (開発: 20 works of TYPE-MOON, 19 of Key, 12 of miHoYo, 116 of AliceSoft), and so does VNDB; it would be a relation of its own beside `lineage`.
- **No source says which works under `touhou` are its author's** and which are licensed or made by fans; Bangumi's 同人 is on both, since the games themselves are doujin. The same maker field says 上海アリス幻樂団 for 19 of the 175 and is empty for others of its games, so it would settle only some.
- **Two franchises of one world are not tied.** `magic_kaito` and `meitantei_conan`, `burn_the_witch` and `bleach`, `ginga_tetsudou_999` and `harlock_saga` share a world and no tag. Bangumi relates works of 86 such pairs of tags; it would be a tie that carries nothing, unlike `lineage`. `project_sekai` is the same case with `vocaloid`: 17% of its posts carry that tag, and most of its cast is its own.
- **271 franchises have no Korean name.** A work of the same title has one for 55 of them (소드 아트 온라인), and the search finds that work, whose page is the franchise's. The rest (프리티 시리즈) need a person.
- A work with no tag, no related work, no franchise named by its title or its labels, and one character or none in its cast stays on its own until `works` in `authority/works/` says otherwise, as it does for `初音ミク -Project DIVA-` and seventeen more, six of them books and films of Vocaloid songs (千本桜): 8 of the 12 placed works labelled `Vocaloid` are under `vocaloid`, too few for the label to count. One character alone named the right franchise for 91.5% of 284 works, against 99.0% for two or more. A title that starts with the name of one of its cast named it for all of 208 works that have a tag, but only for about four in five of 94 that have none, where the character itself had joined a namesake's tag (ボンバーマン, `mega_man_battle_network_(series)`). Neither counts.
- Bangumi's labels were tried first by name alone: the franchise they named was right 41–53% of the time, since a label is as often a studio, a magazine, a genre (日常, `nichijou`) or a joke. What a label's other works are under is what makes it evidence.
- VNDB's "same series" between titles that share no word is as often a brand's line (`痕` and `To Heart`): 4 of 9 such pairs with tags were of one franchise. Those ties are left out, and with them 赫炎のインガノック's to `steampunk_(liarsoft)`.
- Read by eye as ttheme's page shows them, the five earliest works of the 400 best drawn franchises held three wrong lines, since fixed. So were the 90 of 2,040 works placed under a narrower tag that are older than all of its own: about a dozen were wrong, and the rule for strangers (README) moved those. Seen and left: `アニメ店長` first under `lucky_star`, since Bangumi puts it inside that work, and the tales `Barbie` films retell under `barbie_(franchise)`.
- A tag that names a medium is mostly told apart by it and holds the others too (`kingdom_(manga)` its anime), so the medium decides nothing. Six tags hold only works of another one, namesakes: `sonic_the_hedgehog_3_(movie)` the game of 1994, `detective_pikachu_(movie)` the game, `gakkou_no_kaidan_(anime)` a novel.
- `persona` is under no other tag. Wikidata says that series is part of 여신전생 (P179), but only works are asked for as parts; asking for the series in a series too would place it.
- The share of a tag's posts another tag is on comes from a public copy of Danbooru's posts that ends on 2025-10-05, so a tag made since is under another only when Danbooru says so or its qualifier does.
- Effort: makers medium, since they need a field of their own from source to client; the rest small each.

### 13. What the page of a whole series reads

Entities are numbered in the order of their ids, which is how `lookup` finds one, so a series' works lie all over the `entity` files and a page that lists the series reads about a file for each. On 2026-12-23 ttheme's page of `gundam` (369 works and 400 of its cast) asks for 801 files, `pokemon` 630, `final_fantasy` 386 and `marvel` 363. With the data before, which knew one to 62 works of each, they asked for 303, 377, 159 and 71. At 40 ms a file and sixteen at once the page of `gundam` takes 2.3 s. Few visitors wait for it, since ttheme keeps a drawn page for a week.

The host counts them too. GitHub Pages answered 429 after some 6,000 requests from one address within six minutes and went on refusing for about six more. A build of ttheme's site reads 2,775 files on new data, and none on data it has read before, since it keeps them.

A table of each tag's works in the tag's order, with what a list shows (a name per language, year, medium, narrower tag), would put a series into a few files side by side. That adds a table, not a format.

- Effort: medium.

### 14. What the casts leave out

Since 2026-12-23 a well drawn character Bangumi lacks is an entity of its own, and one drawn a thousand times leads its series (README, Casts). Seen and left:

- **373 characters are left out since someone in the series may be them.** By eye about half are: Iron Man is Bangumi's トニー・スターク, whom another tag has, and `captain_america` its Steven Rogers. The rest are namesakes, such as `zero_(mega_man)` beside the ゼロ of Mega Man Zero. A person can say which in `authority/works/`.
- **A tag made after 2025-10-05 has no counts**, since the public copy of Danbooru's posts ends there. Its series now comes from the wiki and its qualifier, but it is no lead by what is drawn.
- **8% of those with 15% of a series' posts are still not in its cast** (697 of 8,755 on 2026-12-25; 20% before the witnesses). Most have no Japanese name in a series Bangumi has a cast for (`giselle_collette_vingt`), so they may already be there under one.
- **About one in ten of the 3,232 joins the witnesses cut was right**, by eye over 95 of them: mostly someone Bangumi knows only by a guest part (周防パトラ in ハミダシクリエイティブ) or in a work its series does not reach (`ia_(vocaloid)`). They stay in the cast of their series as characters of their own, without Bangumi's names.
- **The four floors are read off this data**: 15% and 20 posts, three names and a third. `mise run audit` holds the result, 85% of those with 15% of a series' posts in its cast (92% on 2026-12-25), not the floors.
- **A character of its own seldom has a Korean name or a picture.** Danbooru's wiki lists Korean names for few, and pictures come from Bangumi or AniList by id. Korean Wikipedia's 카아이 유키 has no link its Japanese name can be read from.
- **A thousand posts is one bar for every series.** It suits the large ones; one whose best is drawn 900 times gains nothing by it and keeps the leads its story gives.
- Effort: small each.

## Order

As a consumer needs them.
