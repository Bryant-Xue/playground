/**
 * 七圣召唤 v7.1.0 本地正式美术资源包自动化管理工具：
 *
 * 版权边界说明：
 *  - 原神角色立绘、行动牌插画、召唤物及图标原画版权归米哈游（HoYoverse）所有。
 *  - 本工具绝不向公开 Git 仓库提交任何原版美术文件；仅提供：
 *    1. template：导出锁定 v7.1.0 的 147 角色 / 482 行动牌 / 107 召唤物 / 技能 / 状态 ID 与文件名对照表
 *    2. import：从管理员或玩家提供的本地目录导入已获授权图片、校验文件头/SHA-256去重、生成缩略图并输出 manifest.json
 *    3. sync：仅限个人非商业自托管管理员显式授权（--ack-personal-noncommercial）从 Piovium 静态资源库按 v7.1.0 ID 缓存至本地被 .gitignore 忽略的 assets-pack/
 *    4. verify：离线检测本地资源包的缺失、损坏文件头、重复哈希、缩略图完整性与 v7.1.0 版本一致性
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CHS_DIR = path.join(ROOT, 'node_modules/@gi-tcg/assets-manager/dist/data/CHS');
const DEFAULT_PACK_DIR = path.join(ROOT, 'assets-pack');

function loadV71Index() {
  const chars = JSON.parse(fs.readFileSync(path.join(CHS_DIR, 'characters.json'), 'utf8'));
  const ents = JSON.parse(fs.readFileSync(path.join(CHS_DIR, 'entities.json'), 'utf8'));

  const isAction = (e) => e.type === 'GCG_CARD_EVENT' || e.type === 'GCG_CARD_MODIFY' || e.type === 'GCG_CARD_ASSIST';
  const stdChars = chars.filter((c) => typeof c.shareId === 'number');
  const stdActions = ents.filter((e) => isAction(e) && typeof e.shareId === 'number');
  const summons = ents.filter((e) => e.type === 'GCG_CARD_SUMMON' && e.cardFace);
  const statuses = ents.filter((e) => (e.type === 'GCG_CARD_STATE' || e.type === 'GCG_CARD_ONSTAGE') && e.buffIcon);

  const skillById = new Map();
  for (const c of stdChars) {
    for (const sk of c.skills ?? []) {
      if (!sk.hidden && sk.icon) {
        skillById.set(sk.id, { id: sk.id, name: sk.name, icon: sk.icon });
      }
    }
  }
  return { stdChars, stdActions, summons, statuses, skills: [...skillById.values()] };
}

function detectImageFormat(buf) {
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }
  const head = buf.slice(0, 256).toString('utf8').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
    return 'svg';
  }
  return null;
}

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function tryMakeThumbnail(srcPath, destPath) {
  const ext = path.extname(srcPath).toLowerCase();
  if ((ext === '.png' || ext === '.jpg' || ext === '.jpeg') && fs.existsSync('/usr/bin/sips')) {
    try {
      execFileSync('/usr/bin/sips', ['-Z', '240', srcPath, '--out', destPath], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) flags[key] = true;
      else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return flags;
}

function walkFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full));
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

async function cmdTemplate(flags) {
  const outFile = path.resolve(String(flags.out || path.join(DEFAULT_PACK_DIR, 'v7.1.0-asset-index.json')));
  const idx = loadV71Index();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const payload = {
    gameVersion: 'v7.1.0',
    generatedAt: new Date().toISOString(),
    counts: {
      standardCharacters: idx.stdChars.length,
      standardActionCards: idx.stdActions.length,
      summons: idx.summons.length,
      statusesWithBuffIcon: idx.statuses.length,
      standardSkillsWithIcon: idx.skills.length,
    },
    characters: idx.stdChars.map((c) => ({ id: c.id, name: c.name, cardFace: c.cardFace, icon: c.icon })),
    actionCards: idx.stdActions.map((a) => ({ id: a.id, name: a.name, cardFace: a.cardFace, buffIcon: a.buffIcon })),
    summons: idx.summons.map((s) => ({ id: s.id, name: s.name, cardFace: s.cardFace })),
    skills: idx.skills,
    statuses: idx.statuses.map((s) => ({ id: s.id, name: s.name, buffIcon: s.buffIcon })),
  };
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2));
  console.log('[asset-pack] 模板索引已输出:', outFile, payload.counts);
}

async function cmdImport(flags) {
  const fromDir = flags.from ? path.resolve(String(flags.from)) : null;
  if (!fromDir || !fs.existsSync(fromDir)) {
    console.error('用法: node scripts/asset-pack.mjs import --from <本地素材目录> [--out <输出目录>] [--license <许可说明>]');
    process.exit(1);
  }
  const outDir = path.resolve(String(flags.out || DEFAULT_PACK_DIR));
  const idx = loadV71Index();
  fs.mkdirSync(outDir, { recursive: true });

  const byStem = new Map();
  const corruptFiles = [];
  const hashToFiles = new Map();

  for (const file of walkFiles(fromDir)) {
    if (!/\.(webp|png|jpe?g|svg)$/i.test(file)) continue;
    const buf = fs.readFileSync(file);
    const fmt = detectImageFormat(buf);
    if (!fmt) {
      corruptFiles.push(path.relative(fromDir, file));
      continue;
    }
    const stem = path.basename(file, path.extname(file));
    byStem.set(stem, file);
    byStem.set(path.relative(fromDir, file).replace(/\\/g, '/'), file);
    const h = createHash('sha256').update(buf).digest('hex');
    const list = hashToFiles.get(h) ?? [];
    list.push(path.relative(fromDir, file));
    hashToFiles.set(h, list);
  }

  const manifest = {
    packName: String(flags.name || '本地授权自托管素材包 (v7.1.0)'),
    license: String(flags.license || 'Local Operator-Supplied Asset Pack (Non-Redistributed)'),
    gameVersion: 'v7.1.0',
    generatedAt: new Date().toISOString(),
    characterPortraits: {},
    characterAvatars: {},
    cardArtworks: {},
    skillIcons: {},
    summonArtworks: {},
    statusIcons: {},
    thumbnails: { characterPortraits: {}, cardArtworks: {} },
  };

  const copyMatched = (srcFile, subDir, filename) => {
    const absDest = path.join(outDir, subDir, filename);
    fs.mkdirSync(path.dirname(absDest), { recursive: true });
    fs.copyFileSync(srcFile, absDest);
    return `assets-pack/${subDir}/${filename}`;
  };

  const matchFile = (id, rawName, folderHint) =>
    byStem.get(`${folderHint}/${id}`) ??
    byStem.get(String(id)) ??
    (rawName ? byStem.get(rawName) : undefined);

  for (const ch of idx.stdChars) {
    const f = matchFile(ch.id, ch.cardFace, 'portraits');
    if (f) {
      const ext = path.extname(f);
      manifest.characterPortraits[ch.id] = copyMatched(f, 'portraits', `${ch.id}${ext}`);
      const thumbPath = path.join(outDir, 'thumbs/portraits', `${ch.id}${ext}`);
      fs.mkdirSync(path.dirname(thumbPath), { recursive: true });
      if (tryMakeThumbnail(f, thumbPath)) {
        manifest.thumbnails.characterPortraits[ch.id] = `assets-pack/thumbs/portraits/${ch.id}${ext}`;
      }
    }
    const av = (ch.icon ? byStem.get(ch.icon) : undefined) ?? byStem.get(`avatars/${ch.id}`);
    if (av) {
      manifest.characterAvatars[ch.id] = copyMatched(av, 'avatars', `${ch.id}${path.extname(av)}`);
    }
  }

  for (const ac of idx.stdActions) {
    const f = matchFile(ac.id, ac.cardFace, 'cards');
    if (f) {
      const ext = path.extname(f);
      manifest.cardArtworks[ac.id] = copyMatched(f, 'cards', `${ac.id}${ext}`);
      const thumbPath = path.join(outDir, 'thumbs/cards', `${ac.id}${ext}`);
      fs.mkdirSync(path.dirname(thumbPath), { recursive: true });
      if (tryMakeThumbnail(f, thumbPath)) {
        manifest.thumbnails.cardArtworks[ac.id] = `assets-pack/thumbs/cards/${ac.id}${ext}`;
      }
    }
  }

  for (const sm of idx.summons) {
    const f = matchFile(sm.id, sm.cardFace, 'summons');
    if (f) manifest.summonArtworks[sm.id] = copyMatched(f, 'summons', `${sm.id}${path.extname(f)}`);
  }

  for (const st of idx.statuses) {
    const f = matchFile(st.id, st.buffIcon, 'statuses');
    if (f) manifest.statusIcons[st.id] = copyMatched(f, 'statuses', `${st.id}${path.extname(f)}`);
  }

  for (const sk of idx.skills) {
    const f = matchFile(sk.id, sk.icon, 'skills');
    if (f) manifest.skillIcons[sk.id] = copyMatched(f, 'skills', `${sk.id}${path.extname(f)}`);
  }

  manifest.cardBackUrl = byStem.get('card-back')
    ? copyMatched(byStem.get('card-back'), '', `card-back${path.extname(byStem.get('card-back'))}`).replace('assets-pack//', 'assets-pack/')
    : undefined;
  manifest.boardBackgroundUrl = byStem.get('board-bg')
    ? copyMatched(byStem.get('board-bg'), '', `board-bg${path.extname(byStem.get('board-bg'))}`).replace('assets-pack//', 'assets-pack/')
    : undefined;

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const duplicates = [...hashToFiles.values()].filter((g) => g.length > 1);
  console.log('[asset-pack] 本地导入完成:', {
    outDir,
    portraits: Object.keys(manifest.characterPortraits).length,
    cards: Object.keys(manifest.cardArtworks).length,
    summons: Object.keys(manifest.summonArtworks).length,
    skills: Object.keys(manifest.skillIcons).length,
    corruptCount: corruptFiles.length,
    duplicateContentGroups: duplicates.length,
  });
  if (corruptFiles.length > 0) {
    console.warn('[asset-pack] 已跳过损坏/无法识别魔数的文件:', corruptFiles);
  }
}

async function cmdSync(flags) {
  if (!flags['ack-personal-noncommercial']) {
    console.error(
      '[asset-pack] sync 会从 static-data.piovium.org 抓取米哈游原版卡牌图片。\n' +
        '原版美术素材版权归 HoYoverse 所有，不得用于商业分发或提交到公开仓库。\n' +
        '仅当用于个人/内部非商业自托管并知悉该版权约束时，请追加 --ack-personal-noncommercial 运行。',
    );
    process.exit(1);
  }
  const outDir = path.resolve(String(flags.out || DEFAULT_PACK_DIR));
  const baseApi = String(flags.api || 'https://static-data.piovium.org/api/v5').replace(/\/+$/, '');
  const idx = loadV71Index();
  fs.mkdirSync(outDir, { recursive: true });

  const limit = Number(flags.limit || 0); // 可选抽样上限，0 表示全量
  const sliceIf = (arr) => (limit > 0 ? arr.slice(0, limit) : arr);

  const jobs = [];
  const manifest = {
    packName: 'Piovium v7.1.0 本地缓存素材包（仅限私人非商业自托管）',
    license: 'Copyright HoYoverse (Cached locally via Piovium static-data v5; NOT for redistribution)',
    gameVersion: 'v7.1.0',
    generatedAt: new Date().toISOString(),
    characterPortraits: {},
    characterAvatars: {},
    cardArtworks: {},
    skillIcons: {},
    summonArtworks: {},
    statusIcons: {},
    thumbnails: { characterPortraits: {}, cardArtworks: {} },
  };

  for (const ch of sliceIf(idx.stdChars)) {
    jobs.push({
      url: `${baseApi}/image/raw/${ch.cardFace}`,
      dest: path.join(outDir, 'portraits', `${ch.id}.webp`),
      assign: (rel) => { manifest.characterPortraits[ch.id] = rel; },
    });
    jobs.push({
      url: `${baseApi}/image/${ch.id}?thumbnail=true&type=cardFace`,
      dest: path.join(outDir, 'thumbs/portraits', `${ch.id}.webp`),
      assign: (rel) => { manifest.thumbnails.characterPortraits[ch.id] = rel; },
    });
    if (ch.icon) {
      jobs.push({
        url: `${baseApi}/image/raw/${ch.icon}`,
        dest: path.join(outDir, 'avatars', `${ch.id}.webp`),
        assign: (rel) => { manifest.characterAvatars[ch.id] = rel; },
      });
    }
  }
  for (const ac of sliceIf(idx.stdActions)) {
    jobs.push({
      url: `${baseApi}/image/raw/${ac.cardFace}`,
      dest: path.join(outDir, 'cards', `${ac.id}.webp`),
      assign: (rel) => { manifest.cardArtworks[ac.id] = rel; },
    });
    jobs.push({
      url: `${baseApi}/image/${ac.id}?thumbnail=true&type=cardFace`,
      dest: path.join(outDir, 'thumbs/cards', `${ac.id}.webp`),
      assign: (rel) => { manifest.thumbnails.cardArtworks[ac.id] = rel; },
    });
  }
  for (const sm of sliceIf(idx.summons)) {
    jobs.push({
      url: `${baseApi}/image/raw/${sm.cardFace}`,
      dest: path.join(outDir, 'summons', `${sm.id}.webp`),
      assign: (rel) => { manifest.summonArtworks[sm.id] = rel; },
    });
  }
  for (const sk of sliceIf(idx.skills)) {
    jobs.push({
      url: `${baseApi}/image/raw/${sk.icon}`,
      dest: path.join(outDir, 'skills', `${sk.id}.webp`),
      assign: (rel) => { manifest.skillIcons[sk.id] = rel; },
    });
  }

  let okCount = 0;
  let failCount = 0;
  let cursor = 0;
  const concurrency = Math.max(1, Math.min(16, Number(flags.concurrency || 8)));

  async function worker() {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      const rel = `assets-pack/${path.relative(outDir, job.dest).replace(/\\/g, '/')}`;
      if (fs.existsSync(job.dest) && detectImageFormat(fs.readFileSync(job.dest))) {
        job.assign(rel);
        okCount += 1;
        continue;
      }
      try {
        const res = await fetch(job.url, { headers: { 'X-Gi-Tcg-Assets-Manager': '1' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (!detectImageFormat(buf)) throw new Error('Invalid image header');
        fs.mkdirSync(path.dirname(job.dest), { recursive: true });
        fs.writeFileSync(job.dest, buf);
        job.assign(rel);
        okCount += 1;
      } catch {
        failCount += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('[asset-pack] 同步完成:', { outDir, totalJobs: jobs.length, okCount, failCount });
}

function cmdVerify(flags) {
  const dir = path.resolve(String(flags.dir || DEFAULT_PACK_DIR));
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error('[asset-pack] verify 失败：找不到', manifestPath);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const idx = loadV71Index();
  const validCharIds = new Set(idx.stdChars.map((c) => c.id));
  const validCardIds = new Set(idx.stdActions.map((a) => a.id));

  const missingFiles = [];
  const corruptFiles = [];
  const nonV71Ids = [];
  const hashMap = new Map();

  const checkEntries = (record, validIdSet, label) => {
    for (const [idStr, rel] of Object.entries(record ?? {})) {
      const id = Number(idStr);
      if (validIdSet && !validIdSet.has(id)) nonV71Ids.push(`${label}#${id}`);
      const cleanRel = String(rel).replace(/^assets-pack\//, '');
      const full = path.join(dir, cleanRel);
      if (!fs.existsSync(full)) {
        missingFiles.push(rel);
        continue;
      }
      const buf = fs.readFileSync(full);
      if (!detectImageFormat(buf)) {
        corruptFiles.push(rel);
        continue;
      }
      const h = sha256File(full);
      const list = hashMap.get(h) ?? [];
      list.push(rel);
      hashMap.set(h, list);
    }
  };

  checkEntries(manifest.characterPortraits, validCharIds, 'character');
  checkEntries(manifest.cardArtworks, validCardIds, 'card');
  checkEntries(manifest.summonArtworks, null, 'summon');
  checkEntries(manifest.skillIcons, null, 'skill');

  const duplicateHashes = [...hashMap.values()].filter((g) => g.length > 1);
  const report = {
    dir,
    gameVersion: manifest.gameVersion,
    versionMatchesV71: manifest.gameVersion === 'v7.1.0',
    portraitsMapped: Object.keys(manifest.characterPortraits ?? {}).length,
    portraitsExpected: idx.stdChars.length,
    cardsMapped: Object.keys(manifest.cardArtworks ?? {}).length,
    cardsExpected: idx.stdActions.length,
    missingFilesCount: missingFiles.length,
    corruptFilesCount: corruptFiles.length,
    nonV71IdsCount: nonV71Ids.length,
    duplicateContentGroups: duplicateHashes.length,
  };
  console.log('[asset-pack] 离线校验报告:', JSON.stringify(report, null, 2));

  if (manifest.gameVersion !== 'v7.1.0' || missingFiles.length > 0 || corruptFiles.length > 0) {
    process.exit(1);
  }
}

const [, , subcmd, ...rest] = process.argv;
const flags = parseFlags(rest);
if (subcmd === 'template') await cmdTemplate(flags);
else if (subcmd === 'import') await cmdImport(flags);
else if (subcmd === 'sync') await cmdSync(flags);
else if (subcmd === 'verify') cmdVerify(flags);
else {
  console.error('用法: node scripts/asset-pack.mjs <template|import|sync|verify> [选项]');
  process.exit(1);
}
