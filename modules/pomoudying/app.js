/*! Pomoudying — hackable typing-practice engine. MIT-style: do whatever you like with it. */
(function(){
'use strict';

/* =========================================================================
   POMOUDYING — a small, hackable typing-practice engine.
   ---------------------------------------------------------------------
   This file is intentionally organized so you can extend it:
     - Add lessons/courses:  window.Pomoudying.addLesson(lesson)
     - React to progress:    window.Pomoudying.on('checkpoint', fn)
     - Build gamification on top of the event bus below.
   See the "PUBLIC API" block at the very end for the full surface.
   ========================================================================= */

/* ---------------------------- helpers ---------------------------- */
const qs = (sel, root) => (root||document).querySelector(sel);
const qsa = (sel, root) => Array.from((root||document).querySelectorAll(sel));
const prefersReducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const prefersSlowUpdates = () => window.matchMedia && window.matchMedia('(update: slow)').matches;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const collapseWhitespace = (str) => str.normalize('NFC').replace(/\s+/g, ' ').trim();
const normalizeLessonText = (str) => str.normalize('NFC').replace(/\r\n?/g, '\n').trim();
function markdownLessonText(markdown, title){
  return markdownLessonTextWithSourceMap(markdown, title).text;
}
function markdownLessonTextWithSourceMap(markdown, title){
  const source = String(markdown).normalize('NFC').replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  const output = [];
  let inCodeBlock = false;
  let skippedTitle = false;
  let lineOffset = 0;
  lines.forEach(rawLine => {
    const rawOffset = lineOffset;
    lineOffset += rawLine.length + 1;
    const fence = rawLine.match(/^\s*(```+|~~~+)/);
    if(fence){
      inCodeBlock = !inCodeBlock;
      return;
    }
    if(inCodeBlock){
      output.push({
        text:rawLine,
        indices:Array.from({ length:rawLine.length }, (_, i) => rawOffset + i),
        newlineIndex:rawOffset + rawLine.length
      });
      return;
    }
    if(/^\s*(?:-{3,}|_{3,}|\*{3,})\s*$/.test(rawLine)) return;
    let line = rawLine;
    let prefixLength = 0;
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if(heading){
      if(!skippedTitle && title && heading[1].trim().toLowerCase() === title.trim().toLowerCase()){
        skippedTitle = true;
        return;
      }
      const headingPrefix = line.match(/^\s{0,3}#{1,6}\s+/);
      if(headingPrefix){
        prefixLength += headingPrefix[0].length;
        line = line.slice(headingPrefix[0].length);
      }
    }
    if(/^\s*\|.*\|\s*$/.test(line)){
      const trimmed = line.trim();
      const content = trimmed.replace(/^\|/, '').replace(/\|$/, '');
      const segments = content.split('|');
      const cells = segments.map(cell => cell.trim());
      if(cells.length > 1 && cells.every(cell => /^:?-{3,}:?$/.test(cell))) return;
      const lineStart = rawOffset + prefixLength + line.indexOf(trimmed) + (trimmed.startsWith('|') ? 1 : 0);
      let segmentOffset = lineStart;
      const text = [];
      const indices = [];
      segments.forEach((segment, index) => {
        const cell = segment.trim();
        const leading = segment.length - segment.trimStart().length;
        text.push(cell);
        for(let i = 0; i < cell.length; i++) indices.push(segmentOffset + leading + i);
        if(index < segments.length - 1){
          text.push(' ');
          indices.push(segmentOffset + segment.length);
        }
        segmentOffset += segment.length + 1;
      });
      line = text.join('');
      output.push({ text:line, indices, newlineIndex:rawOffset + rawLine.length });
      return;
    } else {
      const quote = line.match(/^\s{0,3}>\s?/);
      if(quote){
        prefixLength += quote[0].length;
        line = line.slice(quote[0].length);
      }
      const list = line.match(/^\s*(?:[-+*]|\d+[.)])\s+/);
      if(list){
        prefixLength += list[0].length;
        line = line.slice(list[0].length);
      }
    }
    output.push({
      text:line,
      indices:Array.from({ length:line.length }, (_, i) => rawOffset + prefixLength + i),
      newlineIndex:rawOffset + rawLine.length
    });
  });
  const joined = output.map(line => line.text).join('\n');
  const mappedIndices = [];
  output.forEach((line, index) => {
    mappedIndices.push(...line.indices);
    if(index < output.length - 1) mappedIndices.push(line.newlineIndex);
  });
  const leading = joined.length - joined.trimStart().length;
  const trailing = joined.trimEnd().length;
  return {
    text:normalizeLessonText(joined),
    sourceIndices:mappedIndices.slice(leading, trailing)
  };
}
function markdownLessonMilestones(markdown, title){
  const parsed = markdownLessonTextWithSourceMap(markdown, title);
  if(parsed.text.length < 1200) return [];
  const milestones = [];
  let lineOffset = 0;
  let inCodeBlock = false;
  String(markdown).normalize('NFC').replace(/\r\n?/g, '\n').split('\n').forEach(line => {
    const rawOffset = lineOffset;
    lineOffset += line.length + 1;
    if(/^\s*(```+|~~~+)/.test(line)){
      inCodeBlock = !inCodeBlock;
      return;
    }
    if(inCodeBlock) return;
    const heading = line.match(/^\s{0,3}(#{2,6})\s+(.+?)\s*#*\s*$/);
    if(!heading) return;
    const headingTitle = parseInlineMarkdown(heading[2]).text.trim();
    if(!headingTitle || headingTitle.toLowerCase() === title.trim().toLowerCase()) return;
    const headingStart = rawOffset + line.indexOf(heading[2]);
    const position = parsed.sourceIndices.findIndex(index => index >= headingStart && index < rawOffset + line.length);
    if(position >= 0) milestones.push({ title:headingTitle, position });
  });
  return milestones.length > 1 ? milestones : [];
}
function lessonMilestoneIndex(milestones, position, textLength){
  return milestones.findIndex((milestone, index) => {
    const end = milestones[index + 1]?.position ?? textLength;
    return position >= milestone.position && position < end;
  });
}
function lessonMilestoneProgressCounts(milestones, positions, textLength){
  const progress = milestones.map(() => 0);
  positions.forEach(position => {
    const index = lessonMilestoneIndex(milestones, position, textLength);
    if(index >= 0) progress[index]++;
  });
  return progress;
}
function setLessonTypedPosition(milestones, positions, progress, position, isTyped, textLength){
  const wasTyped = positions.has(position);
  if(wasTyped === isTyped) return;
  if(isTyped) positions.add(position);
  else positions.delete(position);
  const index = lessonMilestoneIndex(milestones, position, textLength);
  if(index >= 0){
    const change = isTyped ? 1 : -1;
    progress[index] = Math.max(0, (progress[index] || 0) + change);
  }
}
function restoreLessonTypedPositions(ranges, textLength, fallbackPosition){
  const positions = new Set();
  const addRange = (start, end) => {
    const safeStart = Math.max(0, Math.min(textLength, start));
    const safeEnd = Math.max(safeStart, Math.min(textLength, end));
    for(let position = safeStart; position < safeEnd; position++) positions.add(position);
  };
  if(Array.isArray(ranges)){
    ranges.forEach(range => {
      if(!Array.isArray(range) || range.length < 2) return;
      const start = Number(range[0]), end = Number(range[1]);
      if(Number.isInteger(start) && Number.isInteger(end) && end > start) addRange(start, end);
    });
  } else {
    const position = Number(fallbackPosition);
    if(Number.isFinite(position) && position > 0) addRange(0, Math.floor(position));
  }
  return positions;
}
function compactLessonTypedPositions(positions){
  const ranges = [];
  Array.from(positions).sort((a, b) => a - b).forEach(position => {
    const previous = ranges[ranges.length - 1];
    if(previous && position <= previous[1]) previous[1] = Math.max(previous[1], position + 1);
    else ranges.push([position, position + 1]);
  });
  return ranges;
}
function parseMarkdownLessonFile(source, filename, preserveMarkdown = false){
  const normalized = String(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const frontmatter = normalized.match(/^\n*---\n([\s\S]*?)\n---(?:\n|$)/);
  const metadata = {};
  let body = normalized;
  if(frontmatter){
    frontmatter[1].split('\n').forEach(line => {
      const field = line.match(/^([A-Za-z][\w-]*):\s*(.*?)\s*$/);
      if(!field) return;
      const value = field[2];
      if(value.startsWith('"')){
        try{ metadata[field[1]] = JSON.parse(value); }
        catch(e){ metadata[field[1]] = value.slice(1, -1); }
      }else if(/^'.*'$/.test(value)){
        metadata[field[1]] = value.slice(1, -1).replace(/''/g, "'");
      }else if(value.startsWith('[') || value.startsWith('{')){
        try{ metadata[field[1]] = JSON.parse(value); }
        catch(e){ metadata[field[1]] = value; }
      }else{
        metadata[field[1]] = value;
      }
    });
    body = normalized.slice(frontmatter[0].length);
  }
  const firstHeading = body.match(/^\s{0,3}#\s+(.+)$/m);
  const title = String(metadata.title || (firstHeading && firstHeading[1]) || filename.replace(/\.(?:md|txt)$/i, '')).trim();
  const parsedBody = preserveMarkdown ? null : markdownLessonTextWithSourceMap(body, title);
  const text = preserveMarkdown ? normalizeLessonText(body) : parsedBody.text;
  const milestones = !preserveMarkdown && /^c05\./i.test(filename)
    ? markdownLessonMilestones(body, title)
    : [];
  if(!title || !text) throw new Error(`Markdown lesson "${filename}" needs a title and body`);
  const lesson = {
    id:String(metadata.id || slugify(filename.replace(/\.(?:md|txt)$/i, ''))),
    title,
    course:String(metadata.course || 'More Lessons').trim(),
    text,
    ...(milestones.length ? { milestones } : {}),
    targetWPM:optionalInt(metadata.targetWPM, 5, 200) ?? 30,
    targetAccuracy:optionalInt(metadata.targetAccuracy, 50, 100) ?? 95
  };
  const courseId = normalizeCourseId(metadata.courseId);
  const order = optionalOrder(metadata.order);
  const courseOrder = optionalOrder(metadata.courseOrder);
  if(courseId) lesson.courseId = courseId;
  if(order !== null) lesson.order = order;
  if(courseOrder !== null) lesson.courseOrder = courseOrder;
  if(Array.isArray(metadata.objectives)) lesson.objectives = metadata.objectives;
  if(Array.isArray(metadata.topics)) lesson.topics = metadata.topics;
  return lesson;
}
function parseMarkdownLessonBundle(source, filename){
  const normalized = String(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const header = normalized.match(/^<!-- pomoudying-lessons-markdown\.v1:([a-z0-9-]+) -->\s*/i);
  if(!header) return null;
  const marker = `<!-- pomoudying-lesson:${header[1]} -->`;
  let bundleSource = normalized.slice(header[0].length);
  let marks = [];
  const marksMarker = `<!-- pomoudying-marks.v1:${header[1]} -->`;
  const marksIndex = bundleSource.lastIndexOf(marksMarker);
  if(marksIndex >= 0){
    try{
      marks = JSON.parse(bundleSource.slice(marksIndex + marksMarker.length).trim());
    }catch(e){
      throw new Error('The Markdown lesson export contains invalid mark data.');
    }
    if(!Array.isArray(marks)) throw new Error('The Markdown lesson export contains invalid mark data.');
    bundleSource = bundleSource.slice(0, marksIndex).trimEnd();
  }
  const sections = bundleSource.split(marker).slice(1)
    .map(section => section.trim()).filter(Boolean);
  if(!sections.length) throw new Error('The Markdown lesson export contains no lessons.');
  return {
    lessons:sections.map((section, index) =>
      parseMarkdownLessonFile(section, `${filename.replace(/\.(?:md|txt)$/i, '')}-${index + 1}.txt`, true)
    ),
    marks
  };
}
function buildMarkdownLessonBundle(lessons, marks = []){
  const token = generatedId('markdown');
  const header = `<!-- pomoudying-lessons-markdown.v1:${token} -->`;
  const lessonSections = lessons.map(lesson => {
    const metadata = [
      `id: ${JSON.stringify(lesson.id)}`,
      `title: ${JSON.stringify(lesson.title)}`,
      `course: ${JSON.stringify(lesson.course || 'My Lessons')}`,
      ...(lesson.courseId ? [`courseId: ${JSON.stringify(lesson.courseId)}`] : []),
      `targetWPM: ${lesson.targetWPM ?? 30}`,
      `targetAccuracy: ${lesson.targetAccuracy ?? 95}`,
      ...(lesson.order != null ? [`order: ${lesson.order}`] : []),
      ...(lesson.courseOrder != null ? [`courseOrder: ${lesson.courseOrder}`] : []),
      ...(Array.isArray(lesson.objectives) ? [`objectives: ${JSON.stringify(lesson.objectives)}`] : []),
      ...(Array.isArray(lesson.topics) ? [`topics: ${JSON.stringify(lesson.topics)}`] : [])
    ];
    return `<!-- pomoudying-lesson:${token} -->\n---\n${metadata.join('\n')}\n---\n${lesson.text}`;
  }).join('\n\n');
  const markSection = Array.isArray(marks) && marks.length
    ? `\n\n<!-- pomoudying-marks.v1:${token} -->\n${JSON.stringify(marks, null, 2)}`
    : '';
  return `${header}\n${lessonSections}${markSection}\n`;
}
function parseInlineMarkdown(source, sourceMap = null, sourceLength = source.length){
  const text = [];
  const sourceIndices = [];
  const formats = [];
  const marks = [
    ['**', 'md-strong'], ['__', 'md-strong'], ['~~', 'md-strike'],
    ['`', 'md-code'], ['*', 'md-em'], ['_', 'md-em']
  ];
  const append = (value, start) => {
    for(let i = 0; i < value.length; i++){
      text.push(value[i]);
      sourceIndices.push(sourceMap ? sourceMap[start + i] : start + i);
    }
  };
  for(let i = 0; i < source.length;){
    const mark = marks.find(([token]) => source.startsWith(token, i));
    const underscore = mark && mark[0][0] === '_';
    const validUnderscoreStart = !underscore || i === 0 || !/[A-Za-z0-9]/.test(source[i - 1]);
    if(mark && validUnderscoreStart && (i === 0 || source[i - 1] !== '\\')){
      const [token, style] = mark;
      const contentStart = i + token.length;
      const close = source.indexOf(token, contentStart);
      if(close > contentStart && !/\s/.test(source[contentStart]) &&
         !/\s/.test(source[close - 1]) && !source.slice(contentStart, close).includes('\n') &&
         (!underscore || close + token.length === source.length || !/[A-Za-z0-9]/.test(source[close + token.length]))){
        const formatStart = text.length;
        append(source.slice(contentStart, close), contentStart);
        formats.push({ start:formatStart, end:text.length, style });
        i = close + token.length;
        continue;
      }
    }
    append(source[i], i);
    i++;
  }
  return { text:text.join(''), sourceIndices, formats, sourceLength };
}
function parseLessonMarkdown(source, lesson){
  if(!lesson || !lesson.custom) return parseInlineMarkdown(source);
  const parsedBlocks = markdownLessonTextWithSourceMap(source, lesson.title);
  return parseInlineMarkdown(parsedBlocks.text, parsedBlocks.sourceIndices, source.length);
}
function sourcePositionForRendered(parsed, position){
  return position < parsed.sourceIndices.length
    ? parsed.sourceIndices[Math.max(0, position)]
    : parsed.sourceLength;
}
const slugify = (str) => str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'lesson';
const courseKey = (title) => String(title || '').trim().toLowerCase();
const normalizeCourseId = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;
const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;
const generatedId = (prefix) => `${prefix}-${window.crypto && typeof window.crypto.randomUUID === 'function'
  ? window.crypto.randomUUID()
  : uid(prefix).slice(prefix.length + 1)}`;
function visitorIdSignals(){
  const nav = window.navigator;
  const brands = Array.from(nav.userAgentData && nav.userAgentData.brands || [])
    .map(item => item.brand)
    .filter(brand => brand && !/not.?a.?brand/i.test(brand))
    .sort();
  const userAgent = nav.userAgent || '';
  const browserFamily = brands.length ? brands.join('+')
    : /Edg\//.test(userAgent) ? 'Edge'
    : /Firefox\//.test(userAgent) ? 'Firefox'
    : /Chrome\//.test(userAgent) ? 'Chrome'
    : /Safari\//.test(userAgent) ? 'Safari'
    : 'Other';
  return {
    browserFamily,
    platform:(nav.userAgentData && nav.userAgentData.platform) || nav.platform || 'unknown',
    language:nav.language || 'unknown',
    timezone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown'
  };
}
async function derivedVisitorId(){
  const source = JSON.stringify({ signals:visitorIdSignals(), nonce:generatedId('seed') });
  if(window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined'){
    try{
      const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
      const shortHash = Array.from(new Uint8Array(digest).slice(0, 12), byte => byte.toString(16).padStart(2, '0')).join('');
      return `ruyez${shortHash.slice(4, 7)}pren`;
    }catch(e){ console.warn('Pomoudying: secure visitor ID hashing is unavailable; using the local fallback hash', e); }
  }
  let first = 2166136261, second = 0x811c9dc5;
  for(let i = 0; i < source.length; i++){
    const code = source.charCodeAt(i);
    first = Math.imul(first ^ code, 16777619) >>> 0;
    second = Math.imul(second ^ code, 2246822519) >>> 0;
  }
  return `user-${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}
function formatTime(ms){
  const s = Math.floor(ms/1000);
  const m = Math.floor(s/60);
  const rem = s%60;
  return `${m}:${String(rem).padStart(2,'0')}`;
}
function strokeQuality(expected, actual){
  const target = String(expected || '').normalize('NFC');
  const typed = String(actual || '').normalize('NFC');
  if(target === typed) return 1;
  const decompose = value => value.normalize('NFD');
  const targetParts = decompose(target);
  const typedParts = decompose(typed);
  const base = value => value.replace(/\p{M}/gu, '');
  if(base(targetParts) !== base(typedParts)) return 0;
  const marks = value => (value.match(/\p{M}/gu) || []).length;
  return marks(targetParts) && marks(typedParts) ? 0.75 : 0.45;
}

// Stats are written one lesson at a time and older/imported data can be partial.
// Read each value defensively so a missing field becomes a gap, never a zero.
function finiteStat(value){
  if(typeof value === 'number') return Number.isFinite(value) ? value : null;
  if(typeof value === 'string' && value.trim() !== ''){
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
function parseArchiveTimestamp(value){
  if(typeof value === 'string'){
    const parsed = Date.parse(value);
    if(Number.isFinite(parsed)) return parsed;
  }
  const numeric = finiteStat(value);
  if(numeric === null) return null;
  const timestamp = Math.abs(numeric) < 100000000000 ? numeric * 1000 : numeric;
  return Number.isFinite(new Date(timestamp).getTime()) ? timestamp : null;
}
function buildCommunityArchiveInsights(peers, localCleanStreak = null){
  const safePeers = Array.isArray(peers) ? peers : [];
  const choose = (label, key, direction, format, dateKey = null) => {
    const candidates = safePeers.map(peer => ({ peer, value:peer[key] }))
      .filter(item => Number.isFinite(item.value) &&
        (key !== 'runs' || item.value > 0) &&
        (key !== 'longestCleanStreak' || Number.isSafeInteger(item.value) && item.value >= 0));
    if(!candidates.length) return { label, holders:[], value:null, format, dateKey };
    const best = candidates.reduce((value, item) => direction < 0
      ? Math.min(value, item.value) : Math.max(value, item.value), candidates[0].value);
    return {
      label,
      holders:candidates.filter(item => item.value === best).map(item => ({
        userId:item.peer.userId,
        date:dateKey ? item.peer[dateKey] : null
      })),
      value:best,
      format,
      dateKey
    };
  };
  const total = safePeers.length;
  const cleanStreakProfiles = safePeers.filter(peer =>
    Number.isSafeInteger(peer.longestCleanStreak) && peer.longestCleanStreak >= 0);
  const coverage = [
    { label:'Best speed', count:safePeers.filter(peer => Number.isFinite(peer.bestWpm)).length },
    { label:'Average accuracy', count:safePeers.filter(peer => Number.isFinite(peer.averageAccuracy)).length },
    { label:'Run-by-run history', count:safePeers.filter(peer => peer.detailedRunCount > 0).length },
    { label:'Dated finishes', count:safePeers.filter(peer => Number.isFinite(peer.latestRunAt)).length },
    { label:'Error-free streak history', count:cleanStreakProfiles.length },
    { label:'Stroke-report history', count:safePeers.filter(peer => peer.hasStrokeReports).length }
  ].map(item => ({ ...item, percent:total ? Math.round(item.count / total * 100) : null }));
  const paceRuns = safePeers.flatMap(peer => peer.paceRuns || []);
  const accuracyProfiles = safePeers.filter(peer => Number.isFinite(peer.averageAccuracy));
  const highAccuracyCount = accuracyProfiles.filter(peer => peer.averageAccuracy >= 95).length;
  const archiveCleanStreak = cleanStreakProfiles.reduce((best, peer) =>
    Math.max(best, peer.longestCleanStreak), 0);
  const personalCleanStreak = finiteStat(localCleanStreak);
  return {
    coverage,
    total,
    accuracyProfiles:accuracyProfiles.length,
    highAccuracyCount,
    highAccuracyPercent:accuracyProfiles.length ? Math.round(highAccuracyCount / accuracyProfiles.length * 100) : null,
    archiveCleanStreak:cleanStreakProfiles.length ? archiveCleanStreak : null,
    cleanStreakShadow:cleanStreakProfiles.length
      ? personalCleanStreak === null
        ? `Archive ghost record: ${archiveCleanStreak.toLocaleString()} error-free keystrokes.`
        : personalCleanStreak > archiveCleanStreak
          ? `You passed the archive shadow by ${(personalCleanStreak - archiveCleanStreak).toLocaleString()} error-free keystrokes.`
          : personalCleanStreak === archiveCleanStreak
            ? `Your all-time record ties the archive shadow at ${archiveCleanStreak.toLocaleString()} error-free keystrokes.`
            : `The archive ghost leads your all-time record by ${(archiveCleanStreak - personalCleanStreak).toLocaleString()} error-free keystrokes.`
      : 'Archive shadow unavailable: no imported profile reports a clean-streak record.',
    paceRuns:{
      eligible:paceRuns.length,
      target:paceRuns.filter(run => run.wpm >= run.targetWpm).length,
      great:paceRuns.filter(run => run.wpm >= run.targetWpm * 1.2).length
    },
    awards:[
      choose('Pace setter', 'bestWpm', 1, 'wpm'),
      choose('Most accurate average', 'averageAccuracy', 1, 'accuracy'),
      choose('Cleanest history', 'errorRate', -1, 'errorRate'),
      choose('Most completed runs', 'runs', 1, 'runs'),
      choose('First recorded finisher', 'earliestRunAt', -1, 'date', 'earliestRunAt'),
      choose('Latest recorded finisher', 'latestRunAt', 1, 'date', 'latestRunAt'),
      choose('Longest error-free streak', 'longestCleanStreak', 1, 'cleanStreak')
    ]
  };
}
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const PEER_STATS_ARCHIVE_FORMAT = 'pomoudying-stats-archive.v1';
const PEER_STATS_SECTIONS = [
  'summary', 'courses', 'runSummary', 'courseStats',
  'lessonRunStats', 'lessonStats', 'sessions', 'runs', 'fragmentCoverage', 'strokeReports'
];
function normalizePeerStatsExport(raw){
  if(!isRecord(raw)) throw new Error('The file must contain one stats export object.');
  const identity = isRecord(raw.identity) ? raw.identity : {};
  const userId = typeof identity.userId === 'string' ? identity.userId.trim()
    : typeof raw.userId === 'string' ? raw.userId.trim() : '';
  if(!userId || userId.length > 160) throw new Error('The stats export is missing a valid user ID.');
  const format = typeof raw.format === 'string' ? raw.format : '';
  if(format && !format.startsWith('pomoudying-user-stats.') &&
      !format.startsWith('studyping-user-stats.')){
    throw new Error(`Unsupported stats format "${format}".`);
  }
  if(!format && !PEER_STATS_SECTIONS.some(section => Object.prototype.hasOwnProperty.call(raw, section))){
    throw new Error('The file does not look like a Pomoudying stats export.');
  }

  const record = {
    userId,
    format:format || 'pomoudying-user-stats.unknown',
    importedAt:new Date().toISOString(),
    ...(typeof raw.exportedAt === 'string' ? { sourceExportedAt:raw.exportedAt } : {}),
    identity:{
      ...(typeof identity.firstSeenAt === 'string' ? { firstSeenAt:identity.firstSeenAt } : {}),
      ...(typeof identity.idStrategy === 'string' ? { idStrategy:identity.idStrategy } : {})
    },
    ...(isRecord(raw.app) ? {
      app:{
        ...(typeof raw.app.name === 'string' ? { name:raw.app.name } : {}),
        ...(Number.isFinite(raw.app.statsSchemaVersion) ? { statsSchemaVersion:raw.app.statsSchemaVersion } : {})
      }
    } : {})
  };
  const warnings = [];
  let acceptedSections = 0;
  PEER_STATS_SECTIONS.forEach(section => {
    if(!Object.prototype.hasOwnProperty.call(raw, section)) return;
    const value = raw[section];
    if(section === 'summary' || section === 'runSummary'){
      if(!isRecord(value)){ warnings.push(section); return; }
      record[section] = value;
    }else if(section === 'courses' || section === 'sessions' || section === 'runs'){
      if(!Array.isArray(value)){ warnings.push(section); return; }
      const entries = value.filter(isRecord);
      if(entries.length !== value.length) warnings.push(section);
      record[section] = section === 'runs'
        ? entries.map(run => ({ ...run, userId }))
        : entries;
    }else if(section === 'courseStats'){
      if(Array.isArray(value)){
        const entries = value.filter(isRecord);
        if(entries.length !== value.length) warnings.push(section);
        record[section] = entries;
      }else if(isRecord(value)){
        record[section] = value;
      }else{
        warnings.push(section);
        return;
      }
    }else if(section === 'lessonRunStats' || section === 'lessonStats'){
      if(!isRecord(value) && !Array.isArray(value)){ warnings.push(section); return; }
      record[section] = value;
    }else if(section === 'fragmentCoverage'){
      const coverage = normalizeFragmentCoverage(value);
      if(!coverage){ warnings.push(section); return; }
      record.fragmentCoverage = coverage;
    }else if(section === 'strokeReports'){
      const reports = normalizeStrokeReports(value);
      if(!reports){ warnings.push(section); return; }
      record.strokeReports = reports;
    }
    acceptedSections++;
  });
  if(acceptedSections === 0){
    throw new Error('The stats export contains no valid data sections.');
  }
  return { record, warnings };
}
function mergeImportedEntries(previous, incoming, keyFor){
  const merged = Array.isArray(previous) ? previous.map(item => ({ ...item })) : [];
  incoming.forEach(item => {
    const key = keyFor(item) || JSON.stringify(item);
    const index = merged.findIndex(existing => (keyFor(existing) || JSON.stringify(existing)) === key);
    if(index < 0){
      merged.push({ ...item });
    }else{
      const current = merged[index];
      merged[index] = {
        ...current,
        ...item,
        ...(isRecord(current.stats) || isRecord(item.stats)
          ? { stats:{ ...(isRecord(current.stats) ? current.stats : {}), ...(isRecord(item.stats) ? item.stats : {}) } }
          : {})
      };
    }
  });
  return merged;
}
function mergeImportedMap(previous, incoming){
  if(Array.isArray(incoming)){
    return Array.isArray(previous)
      ? mergeImportedEntries(previous, incoming, item => item.id || item.lessonId)
      : incoming.length ? incoming : previous;
  }
  if(!isRecord(incoming)) return previous;
  const merged = Object.assign(Object.create(null), isRecord(previous) ? previous : {});
  Object.entries(incoming).forEach(([key, value]) => {
    merged[key] = isRecord(merged[key]) && isRecord(value)
      ? { ...merged[key], ...value }
      : value;
  });
  return merged;
}
function mergePeerStats(existing, incoming){
  const previousImportCount = Number.isSafeInteger(existing.importCount) && existing.importCount > 0
    ? existing.importCount
    : 0;
  const merged = { ...existing, ...incoming, importCount:previousImportCount + 1 };
  ['identity', 'app', 'summary', 'runSummary'].forEach(key => {
    if(isRecord(existing[key]) && isRecord(incoming[key])){
      merged[key] = { ...existing[key], ...incoming[key] };
      if((key === 'summary' || key === 'runSummary') &&
         Number.isFinite(existing[key].longestCleanStreak) && Number.isFinite(incoming[key].longestCleanStreak)){
        merged[key].longestCleanStreak = Math.max(existing[key].longestCleanStreak, incoming[key].longestCleanStreak);
      }
    }
  });
  if(Object.prototype.hasOwnProperty.call(incoming, 'courses')){
    merged.courses = mergeImportedEntries(existing.courses, incoming.courses,
      item => item.courseId || item.id || (typeof item.title === 'string' ? item.title.toLowerCase() : null));
  }
  if(Object.prototype.hasOwnProperty.call(incoming, 'sessions')){
    merged.sessions = mergeImportedEntries(existing.sessions, incoming.sessions,
      item => item.sessionId || item.startedAt);
  }
  if(Object.prototype.hasOwnProperty.call(incoming, 'runs')){
    merged.runs = mergeImportedEntries(existing.runs, incoming.runs,
      item => item.runId || [item.sessionId, item.lessonId, item.startedAt, item.completedAt]
        .filter(value => typeof value === 'string' && value).join('|') || null);
  }
  if(Object.prototype.hasOwnProperty.call(incoming, 'courseStats')){
    if(Array.isArray(incoming.courseStats)){
      merged.courseStats = mergeImportedEntries(existing.courseStats, incoming.courseStats,
        item => item.courseId || item.id || (typeof item.title === 'string' ? item.title.toLowerCase() : null));
    }else{
      merged.courseStats = mergeImportedMap(existing.courseStats, incoming.courseStats);
    }
  }
  ['lessonStats', 'lessonRunStats'].forEach(key => {
    if(Object.prototype.hasOwnProperty.call(incoming, key)){
      merged[key] = mergeImportedMap(existing[key], incoming[key]);
    }
  });
  if(Object.prototype.hasOwnProperty.call(incoming, 'fragmentCoverage')){
    merged.fragmentCoverage = mergeFragmentCoverage(existing.fragmentCoverage, incoming.fragmentCoverage);
  }
  if(Object.prototype.hasOwnProperty.call(incoming, 'strokeReports')){
    merged.strokeReports = mergeStrokeReports(existing.strokeReports, incoming.strokeReports);
  }
  return merged;
}
function normalizePeerStatsArchive(raw){
  if(!isRecord(raw) || raw.format !== PEER_STATS_ARCHIVE_FORMAT){
    throw new Error('The file is not a Pomoudying stats archive.');
  }
  if(!Array.isArray(raw.records) || raw.records.length === 0){
    throw new Error('The stats archive does not contain any user records.');
  }
  const records = new Map();
  const warnings = [];
  raw.records.forEach((entry, index) => {
    let normalized;
    try{
      normalized = normalizePeerStatsExport(entry);
    }catch(e){
      throw new Error(`Stats archive record ${index + 1} is invalid: ${e.message}`);
    }
    if(normalized.warnings.length) warnings.push({ index:index + 1, sections:normalized.warnings });
    const current = records.get(normalized.record.userId);
    records.set(normalized.record.userId, current
      ? mergePeerStats(current, normalized.record)
      : normalized.record);
  });
  return { records:Array.from(records.values()), warnings };
}
function collectGlobalStats(raw){
  const entries = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' ? Object.values(raw) : []);
  let wpmTotal = 0, wpmSamples = 0;
  let accTotal = 0, accSamples = 0;
  let runs = 0, lessons = 0;
  let bestWpm = null, lastAt = null;
  entries.forEach(entry => {
    if(!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const wpm = finiteStat(entry.bestWpm !== undefined ? entry.bestWpm : entry.wpm);
    const acc = finiteStat(entry.bestAccuracy !== undefined ? entry.bestAccuracy : entry.accuracy);
    const attempts = finiteStat(entry.attempts);
    const last = finiteStat(entry.lastAt);
    const completed = attempts !== null && attempts > 0 ? Math.round(attempts) : 0;
    const hasWpm = wpm !== null && (wpm > 0 || completed > 0);
    const hasAcc = acc !== null && acc >= 0 && acc <= 100;
    const hasLast = last !== null && last > 0;
    if(!hasWpm && !hasAcc && completed <= 0 && !hasLast) return;
    lessons++;
    runs += completed;
    if(hasWpm){
      wpmTotal += wpm;
      wpmSamples++;
      if(bestWpm === null || wpm > bestWpm) bestWpm = wpm;
    }
    if(hasAcc){ accTotal += acc; accSamples++; }
    if(hasLast && (lastAt === null || last > lastAt)) lastAt = last;
  });
  return {
    lessons,
    runs,
    avgWpm: wpmSamples ? Math.round(wpmTotal / wpmSamples) : null,
    avgAccuracy: accSamples ? Math.round(accTotal / accSamples) : null,
    bestWpm,
    lastAt
  };
}
function lessonStatsFor(raw, lessonId, aliases = {}){
  if(Array.isArray(raw)){
    return raw.find(entry => isRecord(entry) && (entry.lessonId === lessonId || entry.id === lessonId)) || null;
  }
  if(!isRecord(raw)) return null;
  if(Object.prototype.hasOwnProperty.call(raw, lessonId)) return raw[lessonId];
  if(isRecord(aliases)){
    const alias = Object.keys(aliases).find(sourceId =>
      aliases[sourceId] === lessonId && Object.prototype.hasOwnProperty.call(raw, sourceId)
    );
    if(alias) return raw[alias];
  }
  return null;
}
function hasSavedLessonActivity(result){
  if(!isRecord(result)) return false;
  const attempts = finiteStat(result.attempts);
  const wpm = finiteStat(result.bestWpm ?? result.wpm);
  const accuracy = finiteStat(result.bestAccuracy ?? result.accuracy);
  const lastAt = finiteStat(result.lastAt);
  const legacyDate = typeof result.lastAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(result.lastAt.trim()) &&
    Number.isFinite(Date.parse(result.lastAt));
  return (attempts !== null && attempts > 0) ||
    (wpm !== null && wpm > 0) ||
    (accuracy !== null && accuracy >= 0 && accuracy <= 100) ||
    (lastAt !== null && lastAt > 0) || legacyDate;
}
function describeGlobalStats(stats){
  if(!stats.lessons) return 'No global results yet. Complete a lesson run to start tracking global stats.';
  const parts = [
    `${stats.lessons} lesson${stats.lessons === 1 ? '' : 's'} with saved results`,
    `${stats.runs} completed run${stats.runs === 1 ? '' : 's'}`
  ];
  if(stats.bestWpm !== null) parts.push(`best ${stats.bestWpm} wpm`);
  if(stats.lastAt){
    const date = new Date(stats.lastAt);
    if(!Number.isNaN(date.getTime())) parts.push(`last ${date.toLocaleDateString()}`);
  }
  return `Global stats: ${parts.join(' · ')}. Average speed and accuracy use each lesson's best saved result; lessons without a value are excluded.`;
}

// Merge overlapping / touching [start, end) ranges so a mark inside a marked sentence
// paints as one continuous band with a single pair of rounded ends.
function mergeRanges(ranges){
  const rs = ranges.map(r => [r[0], r[1]]).filter(r => r[1] > r[0]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for(const r of rs){
    const last = out[out.length - 1];
    if(last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push(r);
  }
  return out;
}

// Length of the shared start of two strings (where an edit first changes the text).
function commonPrefix(a, b){
  const n = Math.min(a.length, b.length);
  let i = 0;
  while(i < n && a[i] === b[i]) i++;
  return i;
}
// Length of the shared end of two strings, used with commonPrefix to isolate a change.
function commonSuffix(a, b){
  const n = Math.min(a.length, b.length);
  let i = 0;
  while(i < n && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}
function optionalInt(value, min, max){
  if(value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? clamp(Math.round(n), min, max) : null;
}
function optionalOrder(value){
  return optionalInt(value, -1000000000, 1000000000);
}
function compareOrdered(a, b){
  const aOrder = a.order === null || a.order === undefined ? Infinity : a.order;
  const bOrder = b.order === null || b.order === undefined ? Infinity : b.order;
  return aOrder - bOrder || a.sourceOrder - b.sourceOrder;
}
function countWords(str){
  return (str.match(/\S+/g) || []).length;
}
function countLines(str){
  return str ? str.split('\n').length : 0;
}
function clampExcerpt(str, max = 240){
  const value = String(str || '');
  return value.length > max ? `${value.slice(0, max)}…` : value;
}
function signed(n){
  return n > 0 ? `+${n}` : String(n);
}
function plural(n, one, many){
  return `${n} ${n === 1 ? one : (many || `${one}s`)}`;
}

// Imported JSON is untrusted and may be a hand-written file. Keep only the fields a
// lesson actually uses, fill in defaults, and require the two things a lesson cannot
// work without: a title and some text.
function normalizeImportedLesson(raw){
  if(!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const text = typeof raw.text === 'string' ? normalizeLessonText(raw.text) : '';
  if(!title || !text) return null;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : uid('custom'),
    title,
    text,
    // `course` / targets are optional in an export: null means "leave the existing
    // value alone" when this lesson conflicts with one already in the app.
    course: typeof raw.course === 'string' && raw.course.trim() ? raw.course.trim() : null,
    courseId: normalizeCourseId(raw.courseId),
    order: optionalOrder(raw.order),
    courseOrder: optionalOrder(raw.courseOrder),
    targetWPM: optionalInt(raw.targetWPM, 5, 200),
    targetAccuracy: optionalInt(raw.targetAccuracy, 50, 100),
    objectives: Array.isArray(raw.objectives) ? raw.objectives : null,
    topics: Array.isArray(raw.topics) ? raw.topics : null
  };
}

// A compact, human-readable summary of one text change: size delta, the first
// changed character, and the removed / added chunks around it. This is deliberately
// not a full line diff — it is what the import dialog needs to show quickly.
function summarizeTextChange(before, after){
  const a = normalizeLessonText(String(before || ''));
  const b = normalizeLessonText(String(after || ''));
  const prefix = commonPrefix(a, b);
  const suffix = commonSuffix(a, b);
  const removed = a.slice(prefix, Math.max(prefix, a.length - suffix));
  const added = b.slice(prefix, Math.max(prefix, b.length - suffix));
  return {
    beforeChars: a.length,
    afterChars: b.length,
    deltaChars: b.length - a.length,
    beforeWords: countWords(a),
    afterWords: countWords(b),
    beforeLines: countLines(a),
    afterLines: countLines(b),
    firstChange: prefix,
    removed,
    added,
    removedWords: countWords(removed),
    addedWords: countWords(added),
    removedLines: countLines(removed),
    addedLines: countLines(added)
  };
}

// What differs between the saved copy and the incoming one. Text, title and (when
// the file specifies it) course/targets are compared; the app-level `custom` flag,
// export bookkeeping, and id are not content.
function compareImportedLesson(existing, existingCourseTitle, incoming){
  const changes = [];
  const oldText = normalizeLessonText(String(existing.text || ''));
  if(oldText !== incoming.text){
    changes.push({ field:'Text', kind:'text', ...summarizeTextChange(oldText, incoming.text) });
  }
  if((existing.title || '') !== incoming.title){
    changes.push({ field:'Title', kind:'value', before:existing.title || '', after:incoming.title });
  }
  const existingCourse = existing.course || existingCourseTitle || 'My Lessons';
  if(incoming.course && incoming.course !== existingCourse){
    changes.push({ field:'Course', kind:'value', before:existingCourse, after:incoming.course });
  }
  if(incoming.courseId && incoming.courseId !== (normalizeCourseId(existing.courseId) || courseKey(existingCourse))){
    changes.push({ field:'Course ID', kind:'value', before:normalizeCourseId(existing.courseId) || courseKey(existingCourse), after:incoming.courseId });
  }
  if(incoming.courseOrder !== null && incoming.courseOrder !== (existing.courseOrder ?? null)){
    changes.push({ field:'Course order', kind:'value', before:String(existing.courseOrder ?? 'automatic'), after:String(incoming.courseOrder) });
  }
  const existingWpm = existing.targetWPM != null ? existing.targetWPM : 30;
  if(incoming.targetWPM !== null && incoming.targetWPM !== existingWpm){
    changes.push({ field:'Target WPM', kind:'value', before:String(existingWpm), after:String(incoming.targetWPM) });
  }
  const existingAcc = existing.targetAccuracy != null ? existing.targetAccuracy : 95;
  if(incoming.targetAccuracy !== null && incoming.targetAccuracy !== existingAcc){
    changes.push({ field:'Target accuracy', kind:'value', before:`${existingAcc}%`, after:`${incoming.targetAccuracy}%` });
  }
  if(incoming.order !== null && incoming.order !== (existing.order ?? null)){
    changes.push({ field:'Lesson order', kind:'value', before:String(existing.order ?? 'automatic'), after:String(incoming.order) });
  }
  return { same: changes.length === 0, changes };
}

// Images and direct video URLs attached to a mark. Other explicit schemes such
// as javascript: or blob: are rejected before they reach a media element.
function normalizeMediaSrc(src, type = 'image'){
  const s = String(src || '').trim();
  if(!s) return '';
  if(type === 'image' && /^data:image\//i.test(s)) return s;
  if(/^https?:\/\//i.test(s)) return s;
  if(/^[a-z][a-z0-9+.-]*:/i.test(s)) return ''; // any other explicit scheme
  return s; // relative path, e.g. figures/plate-01.png
}
function normalizeMediaItem(raw, fallbackAlt = ''){
  if(!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = raw.type === 'video' ? 'video' : 'image';
  const src = normalizeMediaSrc(raw.src || raw.url || '', type);
  if(!src) return null;
  const caption = typeof raw.caption === 'string' ? raw.caption.trim().slice(0, 240) : '';
  const altText = typeof raw.alt === 'string' ? raw.alt.trim() : '';
  const alt = (altText || caption || fallbackAlt || '').slice(0, 240);
  const playback = type === 'video' && ['range', 'once', 'loop', 'playlist'].includes(raw.playback) ? raw.playback : 'range';
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(type === 'video' ? 'vid' : 'fig'),
    type, src, alt, caption, ...(type === 'video' ? { playback } : {})
  };
}
function normalizeMediaList(list, fallbackAlt = ''){
  return (Array.isArray(list) ? list : [])
    .map(item => normalizeMediaItem(item, fallbackAlt))
    .filter(Boolean);
}
// A mark with media is a media anchor, not a highlighted/digest mark. It
// still participates in media positioning, but it is not painted and is not
// included when turning marks into a practice digest.
function markHasMedia(mark){
  return !!(mark && Array.isArray(mark.media) && mark.media.length);
}

/* ---------------------------- tunables ---------------------------- */
// Auto-pause after this many ms without a keystroke while the clock is running
// (0 disables it). The pause is back-dated to the last keystroke, so the idle
// stretch never counts against your speed.
const IDLE_PAUSE_MS = 30000;

// What a dead key (´ ` ¨ ^ ~) leaves in the typing field while it waits for its vowel.
const ACCENT_ONLY = /^[´`¨^~˜¸¯˘˙˚˝ˇ'"\u0300-\u036F]+$/u;
const SESSION_VISITS_KEY = 'pomoudying.lessonVisits.v1';
const LEGACY_SESSION_VISITS_KEY = 'typingStudio.lessonVisits.v1';
const TEMPLATE_HISTORY_LIMIT = 20;
const TEMPLATE_HISTORY_MAX_CHARS = 500000;

/* ---------------------------- lesson data ---------------------------- */
// Each lesson: { id, title, text, targetWPM, targetAccuracy, objectives?, topics? }
// Objectives are plain data (see evaluateObjective) so custom lessons stay JSON-serializable.
function defaultObjectives(targetWPM, targetAccuracy){
  return [
    { type:'minWpm', value: targetWPM, label: `Reach ${targetWPM} wpm` },
    { type:'minAccuracy', value: targetAccuracy, label: `Keep accuracy at ${targetAccuracy}% or higher` },
    { type:'maxErrors', value: 5, label: 'Fewer than 5 mistakes' }
  ];
}
function evaluateObjective(spec, stats){
  switch(spec.type){
    case 'minWpm': return stats.wpm >= spec.value;
    case 'minAccuracy': return stats.accuracy >= spec.value;
    case 'maxErrors': return stats.errors <= spec.value;
    default: return true; // unknown types pass silently — extend this switch for your own objective types
  }
}

// The lesson opened on first visit (and on any visit with no remembered last
// lesson). It can point to any built-in lesson or static JSON/Markdown lesson;
// change this id to choose what greets a new visitor. If the pack it points to
// can't be fetched (offline, local file:// preview, or the id doesn't exist),
// init() falls back to an available lesson automatically.
const DEFAULT_LESSON_ID = 'evolving-crisis-code-intro';

const DEFAULT_COURSES = [
];

const BADGE_CHARACTER_GROUPS = [
  { id:'em-dash', label:'Em-dash setter', characters:'—' },
  { id:'guillemets', label:'Guillemets', characters:'«»' },
  { id:'curly-quotes', label:'Curly quotes', characters:'‘’“”' },
  { id:'french-accents', label:'French accents', characters:'àâçéèêëîïôùûüÿœÀÂÇÉÈÊËÎÏÔÙÛÜŸŒ' },
  { id:'german-umlauts', label:'Umlauts & sharp s', characters:'äöüÄÖÜßẞ' },
  { id:'latin-e-macron', label:'Latin e with macron', characters:'ēĒ' },
  { id:'tilde-letters', label:'Tilde letters', characters:'ñÑãõÃÕ' }
];
const BADGE_MILESTONES = [
  { id:'target-pace', label:'Nice! Target pace', metric:'targetPaceReached', target:1 },
  { id:'great-pace', label:'Great! 120% pace', metric:'greatPaceReached', target:1 },
  { id:'correct-100', label:'First century', metric:'correctCharacters', target:100 },
  { id:'correct-500', label:'Five hundred strokes', metric:'correctCharacters', target:500 },
  { id:'correct-1000', label:'Thousand keystrokes', metric:'correctCharacters', target:1000 },
  { id:'correct-5000', label:'Five thousand strokes', metric:'correctCharacters', target:5000 },
  { id:'streak-25', label:'Shadow thread', metric:'longestCleanStreak', target:25 },
  { id:'streak-100', label:'Ghost passage', metric:'longestCleanStreak', target:100 },
  { id:'streak-500', label:'Impossible calm', metric:'longestCleanStreak', target:500 },
  { id:'streak-1000', label:'Unbroken myth', metric:'longestCleanStreak', target:1000 },
  { id:'runs-1', label:'First completed lesson', metric:'completedRuns', target:1 },
  { id:'runs-10', label:'Ten completed lessons', metric:'completedRuns', target:10 },
  { id:'runs-25', label:'Twenty-five completed lessons', metric:'completedRuns', target:25 },
  { id:'fragment-1', label:'First fragment', metric:'fragmentsVisited', target:1 },
  { id:'fragment-4', label:'Four corners', metric:'fragmentsVisited', target:4 },
  { id:'fragment-20', label:'Passage cartographer', metric:'fragmentsVisited', target:20 },
  { id:'fragment-50', label:'Unmapped no more', metric:'fragmentsVisited', target:50 },
  { id:'whole-lesson-1', label:'Whole passage', metric:'fullyExploredLessons', target:1 },
  { id:'whole-lesson-10', label:'Course cartographer', metric:'fullyExploredLessons', target:10 },
  { id:'frontier-1', label:'First archive gap', metric:'frontierFragments', target:1 },
  { id:'frontier-4', label:'Four first traces', metric:'frontierFragments', target:4 },
  { id:'frontier-12', label:'Scarce trail', metric:'frontierFragments', target:12 },
  { id:'frontier-30', label:'Last scraps', metric:'frontierFragments', target:30 },
  { id:'stroke-frontier-1', label:'First stroke report', metric:'firstStrokeClaims', target:1 },
  { id:'stroke-frontier-10', label:'Stroke cartographer', metric:'firstStrokeClaims', target:10 },
  { id:'stroke-frontier-50', label:'Glyph pioneer', metric:'firstStrokeClaims', target:50 }
];
const BADGE_CHALLENGE_LIMIT = 32;
const LESSON_FRAGMENT_COUNT = 4;
const BADGE_TRACKED_CHARACTERS = new Set(BADGE_CHARACTER_GROUPS.flatMap(group => Array.from(group.characters)));
const ACCENT_TRAIL_CHARACTERS = new Set(BADGE_CHARACTER_GROUPS
  .filter(group => ['french-accents', 'german-umlauts', 'latin-e-macron', 'tilde-letters'].includes(group.id))
  .flatMap(group => Array.from(group.characters)));
function buildCommunityStrokeInsights(peers){
  const safePeers = Array.isArray(peers) ? peers : [];
  const profileStats = new Map();
  const firstByTarget = new Map();
  const commonMisses = new Map();
  const accentProfiles = new Map(Array.from(ACCENT_TRAIL_CHARACTERS, character => [character, new Set()]));
  let reportingProfiles = 0;
  let totalAttempts = 0;

  safePeers.forEach(peer => {
    if(!isRecord(peer) || typeof peer.userId !== 'string' || !peer.userId.trim()) return;
    const userId = peer.userId.trim();
    const stats = { firstStrokeClaims:0, accentGlyphs:0, hasStrokeReports:false };
    profileStats.set(userId, stats);
    const reports = normalizeStrokeReports(peer.strokeReports);
    if(!reports) return;
    const exactAccents = new Set();
    Object.entries(reports.lessons).forEach(([lessonId, lesson]) => {
      Object.entries(lesson.characters).forEach(([character, report]) => {
        if(report.attempts > 0){
          stats.hasStrokeReports = true;
          totalAttempts = Math.min(Number.MAX_SAFE_INTEGER, totalAttempts + report.attempts);
        }
        const reportedAt = parseArchiveTimestamp(report.firstAt);
        if(reportedAt !== null){
          const targetKey = JSON.stringify([lessonId, character]);
          const current = firstByTarget.get(targetKey);
          if(!current || reportedAt < current.reportedAt){
            firstByTarget.set(targetKey, { lessonId, character, firstAt:report.firstAt, reportedAt, userIds:[userId] });
          }else if(reportedAt === current.reportedAt && !current.userIds.includes(userId)){
            current.userIds.push(userId);
          }
        }
        if(ACCENT_TRAIL_CHARACTERS.has(character) && report.attempts > report.misses){
          exactAccents.add(character);
          accentProfiles.get(character).add(userId);
        }
        if(report.misses > 0){
          const total = commonMisses.get(character) || {
            misses:0, mistakeWeight:0, profiles:new Set(), lessons:new Set()
          };
          total.misses = Math.min(Number.MAX_SAFE_INTEGER, total.misses + report.misses);
          total.mistakeWeight += report.mistakeWeight;
          total.profiles.add(userId);
          total.lessons.add(lessonId);
          commonMisses.set(character, total);
        }
      });
    });
    stats.accentGlyphs = exactAccents.size;
    if(stats.hasStrokeReports) reportingProfiles++;
  });

  const firstReports = Array.from(firstByTarget.values())
    .sort((a, b) => a.reportedAt - b.reportedAt || a.lessonId.localeCompare(b.lessonId) || a.character.localeCompare(b.character));
  firstReports.forEach(report => report.userIds.forEach(userId => {
    const stats = profileStats.get(userId);
    if(stats) stats.firstStrokeClaims++;
  }));
  const missLeaders = Array.from(commonMisses.entries())
    .map(([character, value]) => ({
      character,
      misses:value.misses,
      mistakeWeight:value.mistakeWeight,
      profileCount:value.profiles.size,
      lessonCount:value.lessons.size
    }))
    .sort((a, b) => b.mistakeWeight - a.mistakeWeight || b.misses - a.misses || a.character.localeCompare(b.character))
    .slice(0, 6);
  const accentTrail = Array.from(accentProfiles, ([character, users]) => ({ character, profileCount:users.size }));
  const accentCollectors = Array.from(profileStats.entries())
    .map(([userId, stats]) => ({ userId, glyphs:stats.accentGlyphs }))
    .filter(profile => profile.glyphs > 0)
    .sort((a, b) => b.glyphs - a.glyphs || a.userId.localeCompare(b.userId));

  return {
    profileStats,
    reportingProfiles,
    totalAttempts,
    firstReports,
    totalFirstStrokeClaims:Array.from(profileStats.values()).reduce((total, stats) => total + stats.firstStrokeClaims, 0),
    missLeaders,
    accentTrail,
    discoveredAccentGlyphs:accentTrail.filter(glyph => glyph.profileCount > 0).length,
    accentCollectors
  };
}
function normalizeFragmentCoverage(raw){
  if(!isRecord(raw) || raw.version !== 1 || !isRecord(raw.lessons)) return null;
  const lessons = Object.create(null);
  Object.entries(raw.lessons).slice(0, 2000).forEach(([lessonId, value]) => {
    if(typeof lessonId !== 'string' || !lessonId || lessonId.length > 256 || !isRecord(value)) return;
    const fragmentCount = Number(value.fragmentCount);
    const visitedMask = Number(value.visitedMask);
    if(!Number.isInteger(fragmentCount) || fragmentCount < 1 || fragmentCount > LESSON_FRAGMENT_COUNT ||
       !Number.isSafeInteger(visitedMask) || visitedMask <= 0 ||
       visitedMask > (1 << fragmentCount) - 1) return;
    lessons[lessonId] = { fragmentCount, visitedMask };
  });
  return { version:1, lessons };
}
function mergeFragmentCoverage(previous, incoming){
  const existing = normalizeFragmentCoverage(previous) || { version:1, lessons:Object.create(null) };
  const added = normalizeFragmentCoverage(incoming) || { version:1, lessons:Object.create(null) };
  Object.entries(added.lessons).forEach(([lessonId, next]) => {
    const current = existing.lessons[lessonId];
    existing.lessons[lessonId] = current && current.fragmentCount === next.fragmentCount
      ? { fragmentCount:next.fragmentCount, visitedMask:current.visitedMask | next.visitedMask }
      : { ...next };
  });
  return existing;
}
function normalizeStrokeReports(raw){
  if(!isRecord(raw) || raw.version !== 1 || !isRecord(raw.lessons)) return null;
  const lessons = Object.create(null);
  Object.entries(raw.lessons).slice(0, 2000).forEach(([lessonId, value]) => {
    if(typeof lessonId !== 'string' || !lessonId || lessonId.length > 256 || !isRecord(value) || !isRecord(value.characters)) return;
    const characters = Object.create(null);
    Object.entries(value.characters).slice(0, 512).forEach(([rawCharacter, report]) => {
      const character = String(rawCharacter).normalize('NFC');
      if(Array.from(character).length !== 1 || !isRecord(report)) return;
      const attempts = Number.isSafeInteger(report.attempts) && report.attempts > 0 ? report.attempts : 0;
      const misses = Number.isSafeInteger(report.misses) && report.misses > 0 ? Math.min(attempts, report.misses) : 0;
      const mistakeWeight = finiteStat(report.mistakeWeight);
      const firstAt = typeof report.firstAt === 'string' && parseArchiveTimestamp(report.firstAt) !== null
        ? report.firstAt
        : null;
      if(attempts || firstAt){
        characters[character] = {
          ...(firstAt ? { firstAt } : {}),
          attempts,
          misses,
          mistakeWeight:mistakeWeight === null ? misses : clamp(mistakeWeight, 0, attempts)
        };
      }
    });
    if(Object.keys(characters).length) lessons[lessonId] = { characters };
  });
  return { version:1, lessons };
}
function mergeStrokeReports(previous, incoming){
  const existing = normalizeStrokeReports(previous) || { version:1, lessons:Object.create(null) };
  const added = normalizeStrokeReports(incoming) || { version:1, lessons:Object.create(null) };
  Object.entries(added.lessons).forEach(([lessonId, nextLesson]) => {
    const currentLesson = existing.lessons[lessonId] || { characters:Object.create(null) };
    Object.entries(nextLesson.characters).forEach(([character, next]) => {
      const current = currentLesson.characters[character];
      const dates = [current && current.firstAt, next.firstAt].filter(Boolean);
      const firstAt = dates.reduce((earliest, date) =>
        earliest === null || parseArchiveTimestamp(date) < parseArchiveTimestamp(earliest) ? date : earliest,
      null);
      currentLesson.characters[character] = {
        ...(firstAt ? { firstAt } : {}),
        attempts:Math.max(current ? current.attempts : 0, next.attempts),
        misses:Math.max(current ? current.misses : 0, next.misses),
        mistakeWeight:Math.max(current ? current.mistakeWeight : 0, next.mistakeWeight)
      };
    });
    existing.lessons[lessonId] = currentLesson;
  });
  return existing;
}
function normalizeStrokeClaims(raw){
  const claims = Object.create(null);
  if(!isRecord(raw)) return claims;
  Object.entries(raw).slice(0, 2000).forEach(([lessonId, characters]) => {
    if(typeof lessonId !== 'string' || !lessonId || lessonId.length > 256) return;
    const values = Array.isArray(characters) ? characters : isRecord(characters)
      ? Object.entries(characters).filter(([, claimed]) => claimed === true).map(([character]) => character)
      : [];
    const unique = Array.from(new Set(values.map(value => String(value).normalize('NFC'))))
      .filter(character => Array.from(character).length === 1).slice(0, 512);
    if(unique.length) claims[lessonId] = unique;
  });
  return claims;
}
function mergeStrokeClaims(previous, incoming){
  const merged = normalizeStrokeClaims(previous);
  Object.entries(normalizeStrokeClaims(incoming)).forEach(([lessonId, characters]) => {
    merged[lessonId] = Array.from(new Set([...(merged[lessonId] || []), ...characters])).slice(0, 512);
  });
  return merged;
}
function fragmentCoverageForProgress(progress){
  const normalized = normalizeBadgeProgress(progress);
  const lessons = Object.create(null);
  Object.entries(normalized.visitedFragments).forEach(([lessonId, visitedMask]) => {
    lessons[lessonId] = { fragmentCount:normalized.fragmentCounts[lessonId], visitedMask };
  });
  return { version:1, lessons };
}
function lessonFragmentCount(text){
  return Math.min(LESSON_FRAGMENT_COUNT, String(text || '').trim().length);
}
function countVisitedFragments(mask, fragmentCount = LESSON_FRAGMENT_COUNT){
  let count = 0;
  for(let fragment = 0; fragment < fragmentCount; fragment++){
    if(mask & (1 << fragment)) count++;
  }
  return count;
}
function normalizeBadgeChallenge(value){
  return Array.from(new Set(Array.from(String(value || '').normalize('NFC'))
    .filter(character => !/\s/u.test(character)))).slice(0, BADGE_CHALLENGE_LIMIT).join('');
}
function normalizeBadgeProgress(raw){
  const value = isRecord(raw) ? raw : {};
  const challengeCharacters = normalizeBadgeChallenge(value.challengeCharacters);
  const tracked = new Set([...BADGE_TRACKED_CHARACTERS, ...Array.from(challengeCharacters)]);
  const characters = {};
  if(isRecord(value.characters)){
    Object.entries(value.characters).forEach(([rawCharacter, count]) => {
      const character = String(rawCharacter).normalize('NFC');
      if(Array.from(character).length === 1 && tracked.has(character) && (count === true || Number(count) > 0)){
        characters[character] = true;
      }
    });
  }
  const counter = number => Number.isSafeInteger(number) && number > 0 ? number : 0;
  const flag = number => number === true || counter(number) > 0 ? 1 : 0;
  const normalizeMasks = (rawMasks, rawCounts) => {
    const masks = Object.create(null);
    const counts = Object.create(null);
    if(isRecord(rawMasks)){
      Object.entries(rawMasks).slice(0, 2000).forEach(([lessonId, rawMask]) => {
      const mask = Number(rawMask);
      if(typeof lessonId === 'string' && lessonId.length > 0 && lessonId.length <= 256 && Number.isSafeInteger(mask) && mask >= 0){
        const rawCount = isRecord(rawCounts) ? Number(rawCounts[lessonId]) : NaN;
        const fragmentCount = Number.isInteger(rawCount) && rawCount > 0 && rawCount <= LESSON_FRAGMENT_COUNT
          ? rawCount
          : LESSON_FRAGMENT_COUNT;
        const validMask = mask & ((1 << fragmentCount) - 1);
        if(validMask){
          masks[lessonId] = validMask;
          counts[lessonId] = fragmentCount;
        }
      }
      });
    }
    return { masks, counts };
  };
  const { masks:visitedFragments, counts:fragmentCounts } = normalizeMasks(value.visitedFragments, value.fragmentCounts);
  const { masks:frontierClaims, counts:frontierCounts } = normalizeMasks(value.frontierClaims, value.frontierCounts);
  const strokeReports = normalizeStrokeReports(value.strokeReports) || { version:1, lessons:Object.create(null) };
  const strokeClaims = normalizeStrokeClaims(value.strokeClaims);
  const fragmentEntries = Object.entries(visitedFragments);
  const frontierEntries = Object.entries(frontierClaims);
  const firstStrokeClaims = Object.values(strokeClaims).reduce((total, characters) => total + characters.length, 0);
  return {
    version:1,
    correctCharacters:counter(value.correctCharacters),
    currentCleanStreak:counter(value.currentCleanStreak),
    longestCleanStreak:Math.max(counter(value.currentCleanStreak), counter(value.longestCleanStreak)),
    completedRuns:counter(value.completedRuns),
    targetPaceReached:flag(value.targetPaceReached),
    greatPaceReached:flag(value.greatPaceReached),
    visitedFragments,
    fragmentCounts,
    frontierClaims,
    frontierCounts,
    strokeReports,
    strokeClaims,
    firstStrokeClaims,
    fragmentsVisited:fragmentEntries.reduce((total, [lessonId, mask]) => total + countVisitedFragments(mask, fragmentCounts[lessonId]), 0),
    fullyExploredLessons:fragmentEntries.filter(([lessonId, mask]) => mask === (1 << fragmentCounts[lessonId]) - 1).length,
    frontierFragments:frontierEntries.reduce((total, [lessonId, mask]) => total + countVisitedFragments(mask, frontierCounts[lessonId]), 0),
    characters,
    challengeCharacters,
    historyImported:value.historyImported === true
  };
}
function badgeDefinitions(progress){
  const characters = BADGE_CHARACTER_GROUPS.map(group => ({
    ...group,
    metric:'characters',
    required:Array.from(group.characters),
    description:`Type each exact character ${group.characters} correctly once.`
  }));
  const challenge = Array.from(normalizeBadgeChallenge(progress.challengeCharacters));
  if(challenge.length){
    characters.push({
      id:'personal-character-challenge',
      label:'Your character challenge',
      characters:challenge.join(''),
      metric:'characters',
      required:challenge,
      description:'Type every character you selected correctly once.'
    });
  }
  const milestones = BADGE_MILESTONES.map(milestone => ({
      ...milestone,
      description:milestone.metric === 'targetPaceReached'
        ? 'Reach the lesson target WPM at a typing checkpoint.'
        : milestone.metric === 'greatPaceReached'
          ? 'Reach 120% of the lesson target WPM at a typing checkpoint.'
          : milestone.metric === 'fragmentsVisited'
            ? `Visit ${milestone.target.toLocaleString()} new lesson fragments by typing through them.`
            : milestone.metric === 'fullyExploredLessons'
              ? `Visit every available fragment in ${milestone.target.toLocaleString()} lesson${milestone.target === 1 ? '' : 's'}.`
              : milestone.metric === 'frontierFragments'
                ? `Be the first recorded profile in this archive snapshot to reach ${milestone.target.toLocaleString()} lesson range${milestone.target === 1 ? '' : 's'}; missing reports can make a range look unclaimed.`
                : milestone.metric === 'firstStrokeClaims'
                  ? `Be the first profile in the available archive snapshot to report ${milestone.target.toLocaleString()} target stroke${milestone.target === 1 ? '' : 's'} in a lesson; this is not a live claim.`
                : `Reach ${milestone.target.toLocaleString()} ${milestone.metric === 'completedRuns' ? 'completed lessons' : milestone.metric === 'longestCleanStreak' ? 'consecutive error-free keystrokes' : 'correct keystrokes'}.`
    }));
  const paceBadges = milestones.filter(badge => badge.metric === 'targetPaceReached' || badge.metric === 'greatPaceReached');
  return [
    ...paceBadges,
    ...characters,
    ...milestones.filter(badge => badge.metric !== 'targetPaceReached' && badge.metric !== 'greatPaceReached')
  ];
}
function badgeStatuses(raw){
  const progress = normalizeBadgeProgress(raw);
  return badgeDefinitions(progress).map(badge => {
    const current = badge.metric === 'characters'
      ? badge.required.filter(character => progress.characters[character]).length
      : progress[badge.metric];
    const target = badge.metric === 'characters' ? badge.required.length : badge.target;
    return { ...badge, current, target, earned:current >= target };
  });
}
function mergeBadgeProgress(previous, incoming){
  const merged = normalizeBadgeProgress(previous);
  const added = normalizeBadgeProgress(incoming);
  merged.correctCharacters = Math.max(merged.correctCharacters, added.correctCharacters);
  merged.longestCleanStreak = Math.max(merged.longestCleanStreak, added.longestCleanStreak);
  merged.completedRuns = Math.max(merged.completedRuns, added.completedRuns);
  merged.targetPaceReached = Math.max(merged.targetPaceReached, added.targetPaceReached);
  merged.greatPaceReached = Math.max(merged.greatPaceReached, added.greatPaceReached);
  const mergeMasks = (targetMasks, targetCounts, incomingMasks, incomingCounts) => {
    Object.entries(incomingMasks).forEach(([lessonId, mask]) => {
      const incomingCount = incomingCounts[lessonId];
      if(!Object.prototype.hasOwnProperty.call(targetMasks, lessonId) || targetCounts[lessonId] !== incomingCount){
        targetMasks[lessonId] = mask;
        targetCounts[lessonId] = incomingCount;
      }else{
        targetMasks[lessonId] |= mask;
      }
    });
  };
  mergeMasks(merged.visitedFragments, merged.fragmentCounts, added.visitedFragments, added.fragmentCounts);
  mergeMasks(merged.frontierClaims, merged.frontierCounts, added.frontierClaims, added.frontierCounts);
  merged.strokeReports = mergeStrokeReports(merged.strokeReports, added.strokeReports);
  merged.strokeClaims = mergeStrokeClaims(merged.strokeClaims, added.strokeClaims);
  merged.challengeCharacters = added.challengeCharacters || merged.challengeCharacters;
  merged.characters = { ...merged.characters, ...added.characters };
  merged.historyImported = merged.historyImported || added.historyImported;
  return normalizeBadgeProgress(merged);
}

/* ---------------------------- storage ---------------------------- */
const Storage = {
  LESSONS_KEY:'pomoudying.customLessons.v1',
  STATS_KEY:'pomoudying.stats.v1',
  RUN_HISTORY_KEY:'pomoudying.runHistory.v1',
  BADGES_KEY:'pomoudying.badges.v1',
  OTHER_USER_STATS_KEY:'pomoudying.otherUserStats.v1',
  IDENTITY_KEY:'pomoudying.identity.v1',
  SESSION_ID_KEY:'pomoudying.sessionId.v1',
  SESSION_LESSON_CHANGES_KEY:'pomoudying.sessionLessonChanges.v1',
  PREFS_KEY:'pomoudying.prefs.v1',
  MARKS_KEY:'pomoudying.marks.v1',
  OVERRIDES_KEY:'pomoudying.overrides.v1',
  LESSON_ID_ALIASES_KEY:'pomoudying.lessonIdAliases.v1',
  DELETED_KEY:'pomoudying.deletedLessons.v1',
  POSITIONS_KEY:'pomoudying.positions.v1',
  migrateLegacyData(){
    try{
      const keys = [this.LESSONS_KEY, this.STATS_KEY, this.PREFS_KEY, this.MARKS_KEY,
        this.OVERRIDES_KEY, this.LESSON_ID_ALIASES_KEY, this.DELETED_KEY, this.POSITIONS_KEY,
        this.RUN_HISTORY_KEY, this.OTHER_USER_STATS_KEY, this.IDENTITY_KEY, this.SESSION_ID_KEY];
      keys.forEach(key => {
        ['studyping', 'typingStudio'].forEach(prefix => {
          const legacyKey = key.replace(/^pomoudying\./, `${prefix}.`);
          if(localStorage.getItem(key) === null){
            const legacyValue = localStorage.getItem(legacyKey);
            if(legacyValue !== null) localStorage.setItem(key, legacyValue);
          }
        });
      });
    }catch(e){ console.warn('Pomoudying: could not migrate saved data', e); }
    try{
      if(sessionStorage.getItem(SESSION_VISITS_KEY) === null){
        const legacyVisits = sessionStorage.getItem(LEGACY_SESSION_VISITS_KEY);
        if(legacyVisits !== null) sessionStorage.setItem(SESSION_VISITS_KEY, legacyVisits);
      }
    }catch(e){ /* sessionStorage may be unavailable in private or embedded contexts */ }
  },
  clearLocalData(){
    const legacyKeys = new Set();
    Object.keys(this).filter(name => name.endsWith('_KEY')).forEach(name => {
      ['studyping', 'typingStudio'].forEach(prefix => {
        legacyKeys.add(this[name].replace(/^pomoudying\./, `${prefix}.`));
      });
    });
    legacyKeys.add(LEGACY_SESSION_VISITS_KEY);
    legacyKeys.add(LEGACY_SESSION_VISITS_KEY.replace(/^typingStudio\./, 'studyping.'));
    let cleared = true;
    try{
      const keys = Array.from({ length:localStorage.length }, (_, index) => localStorage.key(index))
        .filter(key => key && (key.startsWith('pomoudying.') || legacyKeys.has(key)));
      keys.forEach(key => localStorage.removeItem(key));
    }catch(e){
      console.warn('Pomoudying: could not clear all local data', e);
      cleared = false;
    }
    try{
      const keys = Array.from({ length:sessionStorage.length }, (_, index) => sessionStorage.key(index))
        .filter(key => key && (key.startsWith('pomoudying.') || legacyKeys.has(key)));
      keys.forEach(key => sessionStorage.removeItem(key));
    }catch(e){
      console.warn('Pomoudying: could not clear all session data', e);
    }
    return cleared;
  },
  loadLessons(){ try{ const raw = localStorage.getItem(this.LESSONS_KEY); return raw ? JSON.parse(raw) : []; }catch(e){ console.warn('Pomoudying: could not read custom lessons', e); return []; } },
  saveLessons(list){ try{ localStorage.setItem(this.LESSONS_KEY, JSON.stringify(list)); }catch(e){ console.warn('Pomoudying: could not save custom lessons', e); } },
  loadStats(){ try{ const raw = localStorage.getItem(this.STATS_KEY); return raw ? JSON.parse(raw) : {}; }catch(e){ return {}; } },
  saveStats(stats){ try{ localStorage.setItem(this.STATS_KEY, JSON.stringify(stats)); }catch(e){ console.warn('Pomoudying: could not save stats', e); } },
  loadBadges(){ try{ const raw = localStorage.getItem(this.BADGES_KEY); return normalizeBadgeProgress(raw ? JSON.parse(raw) : null); }catch(e){ return normalizeBadgeProgress(null); } },
  saveBadges(progress){ try{ localStorage.setItem(this.BADGES_KEY, JSON.stringify(normalizeBadgeProgress(progress))); }catch(e){ console.warn('Pomoudying: could not save badges', e); } },
  loadRunHistory(){
    try{
      const raw = localStorage.getItem(this.RUN_HISTORY_KEY);
      const value = raw ? JSON.parse(raw) : [];
      return Array.isArray(value) ? value.filter(run => run && typeof run === 'object' && !Array.isArray(run)) : [];
    }catch(e){ console.warn('Pomoudying: could not read run history', e); return []; }
  },
  saveRunHistory(runs){
    try{ localStorage.setItem(this.RUN_HISTORY_KEY, JSON.stringify(runs)); return true; }
    catch(e){ console.warn('Pomoudying: could not save run history; export may not include the latest run', e); return false; }
  },
  reassignRunHistoryUserId(previousId, nextId){
    if(!previousId || !nextId || previousId === nextId) return true;
    let raw;
    try{ raw = localStorage.getItem(this.RUN_HISTORY_KEY); }
    catch(e){ console.warn('Pomoudying: could not read run history while changing user ID', e); return false; }
    if(raw === null) return true;
    let runs;
    try{ runs = JSON.parse(raw); }
    catch(e){ console.warn('Pomoudying: could not parse run history while changing user ID', e); return false; }
    if(!Array.isArray(runs)){
      console.warn('Pomoudying: run history has an unsupported shape; user ID change will retry on next visit');
      return false;
    }
    let changed = false;
    const updated = runs.map(run => {
      if(!isRecord(run) || run.userId !== previousId) return run;
      changed = true;
      return { ...run, userId:nextId };
    });
    return !changed || this.saveRunHistory(updated);
  },
  saveIdentity(identity){
    try{ localStorage.setItem(this.IDENTITY_KEY, JSON.stringify(identity)); return true; }
    catch(e){ console.warn('Pomoudying: could not save visitor ID', e); return false; }
  },
  loadOtherUserStats(){
    let raw;
    try{ raw = localStorage.getItem(this.OTHER_USER_STATS_KEY); }
    catch(e){
      const error = new Error('Other-user stats could not be read from local storage.');
      error.cause = e;
      throw error;
    }
    if(raw === null) return [];
    let records;
    try{ records = JSON.parse(raw); }
    catch(e){
      const error = new Error('The saved other-user stats are unreadable. They were left unchanged.');
      error.cause = e;
      throw error;
    }
    if(!Array.isArray(records)) throw new Error('Saved other-user stats have an unsupported storage shape.');
    const ids = new Set();
    records.forEach(record => {
      if(!isRecord(record) || typeof record.userId !== 'string' || !record.userId || !isRecord(record.identity)){
        throw new Error('Saved other-user stats contain an invalid record. They were left unchanged.');
      }
      if(ids.has(record.userId)) throw new Error('Saved other-user stats contain duplicate user IDs. They were left unchanged.');
      ids.add(record.userId);
    });
    return records;
  },
  saveOtherUserStats(records){
    let serialized;
    try{ serialized = JSON.stringify(records); }
    catch(e){
      const error = new Error('Other-user stats could not be serialized.');
      error.cause = e;
      throw error;
    }
    try{ localStorage.setItem(this.OTHER_USER_STATS_KEY, serialized); }
    catch(e){
      const error = new Error('Other-user stats could not be saved. Browser storage may be full or unavailable.');
      error.cause = e;
      throw error;
    }
  },
  async loadOrCreateIdentity(){
    let value = null;
    let raw = null;
    try{
      raw = localStorage.getItem(this.IDENTITY_KEY);
    }catch(e){
      console.warn('Pomoudying: could not read visitor ID; using a temporary ID for this page', e);
      const now = new Date().toISOString();
      return { userId:await derivedVisitorId(), firstSeenAt:now, idGeneratedAt:now, idStrategy:'coarse-derived.v1', persistent:false };
    }
    if(raw){
      try{ value = JSON.parse(raw); }
      catch(e){ console.warn('Pomoudying: saved visitor ID is invalid; generating a new one', e); }
    }
    if(value && value.idStrategy === 'coarse-derived.v1' &&
       typeof value.userId === 'string' && value.userId &&
       typeof value.firstSeenAt === 'string'){
        return value;
    }
    const now = new Date().toISOString();
    const identity = {
      userId:await derivedVisitorId(),
      firstSeenAt:value && typeof value.firstSeenAt === 'string' ? value.firstSeenAt : now,
      idGeneratedAt:now,
      idStrategy:'coarse-derived.v1',
      ...(value && typeof value.userId === 'string' && value.userId
        ? { previousUserId:value.userId }
        : {})
    };
    if(!this.saveIdentity(identity)) identity.persistent = false;
    return identity;
  },
  loadOrCreateSessionId(){
    try{
      const existing = sessionStorage.getItem(this.SESSION_ID_KEY);
      if(existing) return { sessionId:existing, startedAt:sessionStorage.getItem(`${this.SESSION_ID_KEY}.startedAt`) || null };
      const session = { sessionId:generatedId('session'), startedAt:new Date().toISOString() };
      sessionStorage.setItem(this.SESSION_ID_KEY, session.sessionId);
      sessionStorage.setItem(`${this.SESSION_ID_KEY}.startedAt`, session.startedAt);
      return session;
    }catch(e){
      console.warn('Pomoudying: could not persist session ID; using a temporary ID for this page', e);
      return { sessionId:generatedId('session'), startedAt:new Date().toISOString(), persistent:false };
    }
  },
  loadSessionLessonChanges(sessionId){
    try{
      const raw = sessionStorage.getItem(`${this.SESSION_LESSON_CHANGES_KEY}.${sessionId}`);
      if(raw === null) return [];
      const value = JSON.parse(raw);
      if(!Array.isArray(value)) throw new Error('The saved changed-lesson list has an unsupported shape.');
      return Array.from(new Set(value.filter(id => typeof id === 'string' && id)));
    }catch(e){
      console.warn('Pomoudying: could not read current-session lesson changes', e);
      return [];
    }
  },
  saveSessionLessonChanges(sessionId, lessonIds){
    try{
      sessionStorage.setItem(`${this.SESSION_LESSON_CHANGES_KEY}.${sessionId}`, JSON.stringify(lessonIds));
      return true;
    }catch(e){
      console.warn('Pomoudying: could not save current-session lesson changes', e);
      return false;
    }
  },
  loadOverrides(){ try{ const raw = localStorage.getItem(this.OVERRIDES_KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }catch(e){ return {}; } },
  saveOverrides(map){ try{ localStorage.setItem(this.OVERRIDES_KEY, JSON.stringify(map)); }catch(e){ console.warn('Pomoudying: could not save edits', e); } },
  loadLessonIdAliases(){
    try{
      const raw = localStorage.getItem(this.LESSON_ID_ALIASES_KEY);
      const value = raw ? JSON.parse(raw) : {};
      if(!value || typeof value !== 'object' || Array.isArray(value)) return {};
      return Object.fromEntries(Object.entries(value).filter(([id, nextId]) =>
        typeof id === 'string' && id && typeof nextId === 'string' && nextId
      ));
    }catch(e){ console.warn('Pomoudying: could not read lesson ID changes', e); return {}; }
  },
  saveLessonIdAliases(aliases){ try{ localStorage.setItem(this.LESSON_ID_ALIASES_KEY, JSON.stringify(aliases)); }catch(e){ console.warn('Pomoudying: could not save lesson ID changes', e); } },
  loadMarks(){ try{ const raw = localStorage.getItem(this.MARKS_KEY); const v = raw ? JSON.parse(raw) : []; return Array.isArray(v) ? v : []; }catch(e){ return []; } },
  saveMarks(list){ try{ localStorage.setItem(this.MARKS_KEY, JSON.stringify(list)); }catch(e){ console.warn('Pomoudying: could not save marks', e); } },
  loadPrefs(){ try{ const raw = localStorage.getItem(this.PREFS_KEY); return raw ? JSON.parse(raw) : {}; }catch(e){ return {}; } },
  savePrefs(prefs){ try{ localStorage.setItem(this.PREFS_KEY, JSON.stringify(prefs)); }catch(e){ /* ignore */ } },
  loadDeletedLessons(){ try{ const raw = localStorage.getItem(this.DELETED_KEY); const v = raw ? JSON.parse(raw) : []; return Array.isArray(v) ? v : []; }catch(e){ console.warn('Pomoudying: could not read deleted lessons', e); return []; } },
  saveDeletedLessons(ids){ try{ localStorage.setItem(this.DELETED_KEY, JSON.stringify(ids)); }catch(e){ console.warn('Pomoudying: could not save deleted lessons', e); } },
  loadPositions(){ try{ const raw = localStorage.getItem(this.POSITIONS_KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }catch(e){ console.warn('Pomoudying: could not read lesson positions', e); return {}; } },
  savePositions(positions){ try{ localStorage.setItem(this.POSITIONS_KEY, JSON.stringify(positions)); }catch(e){ console.warn('Pomoudying: could not save lesson positions', e); } }
};

/* ---------------------------- sound engine ---------------------------- */
class SoundEngine{
  constructor(){ this.ctx = null; this.noiseBuffer = null; this.enabled = true; }
  ensureContext(){
    if(!this.ctx){
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if(!Ctx) return false;
      this.ctx = new Ctx();
      this.noiseBuffer = this._makeNoiseBuffer();
    }
    if(this.ctx.state === 'suspended') this.ctx.resume();
    return true;
  }
  _makeNoiseBuffer(){
    const len = Math.floor(this.ctx.sampleRate * 0.05);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for(let i=0;i<len;i++) data[i] = Math.random()*2-1;
    return buf;
  }
  playKey({error=false, space=false} = {}){
    if(!this.enabled || !this.ensureContext()) return;
    const t = this.ctx.currentTime;
    // percussive noise "click"
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (error ? 900 : (space ? 1500 : 2500)) + (Math.random()*400-200);
    filter.Q.value = 1.1;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(error?0.16:0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t+0.045);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(t); src.stop(t+0.06);
    // low tonal "thock"
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const base = error ? 130 : (space ? 85 : 210);
    osc.frequency.setValueAtTime(base + (Math.random()*16-8), t);
    osc.frequency.exponentialRampToValueAtTime(base*0.6, t+0.07);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(error?0.11:0.15, t);
    og.gain.exponentialRampToValueAtTime(0.001, t+0.09);
    osc.connect(og).connect(this.ctx.destination);
    osc.start(t); osc.stop(t+0.1);
  }
  playMark(kind){
    if(!this.enabled || !this.ensureContext()) return;
    const t = this.ctx.currentTime;
    // a mark chimes upward, a mask settles downward (like tape being laid down)
    (kind === 'mask' ? [440, 311] : [660, 990]).forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine'; osc.frequency.value = f;
      const g = this.ctx.createGain();
      const s = t + i*0.07;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.1, s+0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, s+0.22);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(s); osc.stop(s+0.25);
    });
  }
  playComplete(){
    if(!this.enabled || !this.ensureContext()) return;
    const t = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f,i)=>{
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      const start = t + i*0.08;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.2, start+0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, start+0.35);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(start); osc.stop(start+0.4);
    });
  }
}

/* ---------------------------- typing engine ---------------------------- */
class TypingEngine extends EventTarget{
  constructor(lesson){
    super();
    this.lesson = lesson;
    this.text = lesson.text.normalize('NFC'); // "a" + combining acute -> "á": one visible letter, one character
    const wordCount = this.text.trim().split(/\s+/).filter(Boolean).length;
    this.checkpointInterval = Math.max(4, Math.ceil(wordCount/4));
    this.reset();
  }
  reset(){
    this.pos = 0;
    this.startTime = null;
    this.endTime = null;
    this.pausedAt = null;
    this.pausedDuration = 0;
    this.keystrokes = 0;
    this.correctKeystrokes = 0;
    this.weightedCorrectKeystrokes = 0;
    this.currentCleanStreak = 0;
    this.longestCleanStreak = 0;
    this.errorEvents = 0;
    this.backspaces = 0;
    this.finished = false;
    this.wordsCompleted = 0;
    this.lastCheckpointWords = 0;
    this.lastCheckpointTime = null;
    this.lastCheckpointChars = 0;
    this.lastCheckpointWeightedCorrect = 0;
    this.lastCheckpointPausedDuration = 0;
  }
  start(){
    if(this.startTime === null){
      this.startTime = performance.now();
      this.lastCheckpointTime = this.startTime;
      this.dispatchEvent(new CustomEvent('start'));
    }
  }
  pause(at){
    // `at` lets a caller back-date the pause (e.g. to the last keystroke when
    // auto-pausing for inactivity) so away time is never counted as typing time.
    if(this.pausedAt === null && this.startTime !== null && !this.finished){
      const t = (typeof at === 'number') ? at : performance.now();
      this.pausedAt = Math.min(performance.now(), Math.max(this.startTime, t));
    }
  }
  resume(){
    if(this.pausedAt !== null){
      this.pausedDuration += performance.now() - this.pausedAt;
      this.pausedAt = null;
    }
  }
  typeChar(ch){
    if(this.finished || this.pos >= this.text.length) return;
    this.start();
    const expected = this.text[this.pos];
    const quality = strokeQuality(expected, ch);
    const correct = quality === 1;
    const index = this.pos;
    this.keystrokes++;
    this.weightedCorrectKeystrokes += quality;
    if(correct){
      this.correctKeystrokes++;
      this.currentCleanStreak++;
      this.longestCleanStreak = Math.max(this.longestCleanStreak, this.currentCleanStreak);
    }else{
      this.errorEvents++;
      this.currentCleanStreak = 0;
    }
    this.pos++;
    this.dispatchEvent(new CustomEvent('keystroke', { detail:{ index, correct, quality, expected, char:ch } }));
    if(quality < 1){
      this.dispatchEvent(new CustomEvent('error', { detail:{ index, expected, actual:ch, quality } }));
    }
    if(expected === ' ' || this.pos >= this.text.length){
      this.wordsCompleted++;
      this.dispatchEvent(new CustomEvent('wordComplete', { detail:{ charIndex:index } }));
      this._maybeCheckpoint();
    }
    if(this.pos >= this.text.length) this._finish();
  }
  backspace(){
    if(this.pos <= 0 || this.finished) return;
    this.pos--;
    this.backspaces++;
    this.dispatchEvent(new CustomEvent('backspace', { detail:{ index:this.pos } }));
  }
  skipToNextWord(){
    if(this.finished) return this.pos;
    let next = this.pos;
    while(next < this.text.length && !/\s/.test(this.text[next])) next++;
    while(next < this.text.length && /\s/.test(this.text[next])) next++;
    const previous = this.pos;
    this.pos = next;
    return next - previous;
  }
  _maybeCheckpoint(){
    if(this.wordsCompleted - this.lastCheckpointWords >= this.checkpointInterval){
      const now = performance.now();
      // Time spent paused since the last checkpoint must not drag this segment's speed down.
      const pausedSince = this.pausedDuration - this.lastCheckpointPausedDuration;
      const elapsedMin = Math.max(0, now - this.lastCheckpointTime - pausedSince) / 60000;
      const charsSince = this.weightedCorrectKeystrokes - this.lastCheckpointWeightedCorrect;
      const wpm = elapsedMin > 0 ? Math.round((charsSince/5)/elapsedMin) : 0;
      this.lastCheckpointWords = this.wordsCompleted;
      this.lastCheckpointTime = now;
      this.lastCheckpointChars = this.pos;
      this.lastCheckpointWeightedCorrect = this.weightedCorrectKeystrokes;
      this.lastCheckpointPausedDuration = this.pausedDuration;
      this.dispatchEvent(new CustomEvent('checkpoint', { detail:{ wpm, charIndex:this.pos-1 } }));
    }
  }
  replaceText(text, pos){
    // Swap the passage mid-run (inline edit). `pos` is how much of it still counts as typed.
    this.text = text;
    const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
    this.checkpointInterval = Math.max(4, Math.ceil(wordCount/4));
    this.pos = Math.max(0, Math.min(pos, text.length));
    this.wordsCompleted = (text.slice(0, this.pos).match(/ /g) || []).length;
    this.lastCheckpointWords = Math.min(this.lastCheckpointWords, this.wordsCompleted);
    this.lastCheckpointChars = Math.min(this.lastCheckpointChars, this.pos);
    this.lastCheckpointWeightedCorrect = Math.min(this.lastCheckpointWeightedCorrect, this.weightedCorrectKeystrokes);
  }
  _finish(){
    this.finished = true;
    this.endTime = performance.now();
    this.dispatchEvent(new CustomEvent('complete', { detail:this.getStats() }));
  }
  getStats(){
    if(this.startTime === null){
      return {
        wpm:0, accuracy:100, elapsedMs:0, keystrokes:0,
        correctKeystrokes:0, weightedCorrectKeystrokes:0, errors:0, backspaces:0
      };
    }
    const now = this.finished ? this.endTime : (this.pausedAt !== null ? this.pausedAt : performance.now());
    const elapsedMs = Math.max(0, now - this.startTime - this.pausedDuration);
    const minutes = elapsedMs/60000;
    const wpm = minutes > 0 ? Math.round((this.weightedCorrectKeystrokes/5)/minutes) : 0;
    const accuracy = this.keystrokes > 0 ? Math.round((this.weightedCorrectKeystrokes/this.keystrokes)*100) : 100;
    return {
      wpm, accuracy, elapsedMs, keystrokes:this.keystrokes,
      correctKeystrokes:this.correctKeystrokes,
      weightedCorrectKeystrokes:this.weightedCorrectKeystrokes,
      errors:this.errorEvents, backspaces:this.backspaces
    };
  }
}

/* ---------------------------- text view ---------------------------- */
class TextView{
  constructor(container, caretEl){
    this.container = container;
    this.caret = caretEl;
    this.charEls = [];
    this.wordEls = [];
    this.wordRanges = [];
    this.wordIndexForChar = [];
    this.badges = [];
    this.strikes = new Map(); // char index -> { ghost, anim, el } for in-flight stroke animations
    this.slowStrikeEl = null;
    this.markedEls = [];      // chars currently carrying a mark class
    this.maskedEls = [];      // chars currently carrying a mask class
    this.deletePreviewEls = [];
    this.badgeData = [];      // checkpoint badges as data, so an inline edit can redraw them
    this.selEls = [];         // chars inside the edit selection
    this.composingEl = null;  // the char showing the "dead key is down" preview
  }
  build(text, keepScroll, formats = []){
    this.strikes.forEach(s => { s.anim.onfinish = s.anim.oncancel = null; s.anim.cancel(); });
    this.strikes.clear();
    this.slowStrikeEl = null;
    qsa('.word, .char.space, .char.whitespace, .checkpoint-badge, .strike-ghost', this.container).forEach(n=>n.remove());
    this.badges = [];
    this.badgeData = [];
    this.selEls = [];
    this.markedEls = [];
    this.maskedEls = [];
    this.deletePreviewEls = [];
    this.composingEl = null;
    this.charEls = new Array(text.length);
    this.wordIndexForChar = new Array(text.length).fill(-1);
    this.wordEls = [];
    this.wordRanges = [];
    const frag = document.createDocumentFragment();
    let formatIndex = 0;
    const addFormat = (el, index) => {
      while(formatIndex < formats.length && formats[formatIndex].end <= index) formatIndex++;
      const format = formats[formatIndex];
      if(format && index >= format.start) el.classList.add(format.style);
    };
    let currentWord = null, wordStart = -1, wIdx = -1;
    for(let i=0;i<text.length;i++){
      const ch = text[i];
      if(ch === ' ' || ch === '\n' || ch === '\t'){
        if(currentWord){ this.wordRanges.push([wordStart, i-1]); currentWord = null; }
        const sp = document.createElement('span');
        sp.className = ch === ' ' ? 'char space' : ch === '\t' ? 'char whitespace tab-char' : 'char whitespace newline-char';
        sp.dataset.idx = String(i);
        addFormat(sp, i);
        if(ch === '\t'){
          sp.textContent = '\t';
          sp.setAttribute('aria-label', 'tab character');
          sp.title = 'Tab character';
        } else if(ch === '\n') {
          sp.textContent = '\n';
          sp.setAttribute('aria-label', 'newline character');
          sp.title = 'Newline character';
        } else {
          sp.textContent = '\u00A0';
          sp.setAttribute('aria-label', 'space character');
          sp.title = 'Space character';
        }
        this.charEls[i] = sp;
        frag.appendChild(sp);
        continue;
      }
      if(!currentWord){
        currentWord = document.createElement('span');
        currentWord.className = 'word';
        wIdx++;
        currentWord.dataset.windex = String(wIdx);
        this.wordEls.push(currentWord);
        wordStart = i;
        frag.appendChild(currentWord);
      }
      const cs = document.createElement('span');
      cs.className = 'char';
      addFormat(cs, i);
      cs.dataset.idx = String(i);
      cs.textContent = ch;
      this.charEls[i] = cs;
      this.wordIndexForChar[i] = wIdx;
      currentWord.appendChild(cs);
    }
    if(currentWord) this.wordRanges.push([wordStart, text.length-1]);
    this.container.appendChild(frag);
    // keepScroll: an inline edit rebuilds the text on every keystroke and must not jump back to the top.
    if(keepScroll) this.caret.style.transform = 'translate(0px, 0px)';
    else { this.container.scrollTop = 0; this.moveCaret(0); }
    this.caret.classList.add('idle');
  }
  setCharState(idx, state){
    const el = this.charEls[idx];
    if(!el) return;
    el.classList.remove('correct','partial','incorrect');
    if(state) el.classList.add(state);
  }
  setDeletePreviews(ranges){
    this.clearDeletePreviews();
    ranges.forEach(({ start, end }) => {
      for(let i = start; i < end; i++){
        const el = this.charEls[i];
        if(el){ el.classList.add('delete-pending'); this.deletePreviewEls.push(el); }
      }
    });
  }
  clearDeletePreviews(){
    this.deletePreviewEls.forEach(el => el.classList.remove('delete-pending'));
    this.deletePreviewEls = [];
  }
  refreshWord(charIdx){
    // Feedback is per-character now (see .char.correct / .char.incorrect) —
    // word-level correctness is still tracked and tagged here as
    // .word-correct / .word-error for anyone who wants to key off it (e.g.
    // style it, or read it in your own code), it's just unstyled by default.
    const wIdx = this.wordIndexForChar[charIdx];
    if(wIdx === undefined || wIdx === -1) return;
    const [s,e] = this.wordRanges[wIdx];
    let hasError = false, allDone = true;
    for(let i=s;i<=e;i++){
      const el = this.charEls[i];
      if(el.classList.contains('incorrect') || el.classList.contains('partial')) hasError = true;
      if(!el.classList.contains('correct') && !el.classList.contains('partial') && !el.classList.contains('incorrect')) allDone = false;
    }
    const wordEl = this.wordEls[wIdx];
    wordEl.classList.toggle('word-error', hasError && allDone);
    wordEl.classList.toggle('word-correct', allDone && !hasError);
  }
  moveCaret(pos){
    let left, top;
    if(pos < this.charEls.length && this.charEls[pos]){
      const el = this.charEls[pos];
      left = el.offsetLeft; top = el.offsetTop;
    } else if(this.charEls.length){
      const el = this.charEls[this.charEls.length-1];
      left = el.offsetLeft + el.offsetWidth; top = el.offsetTop;
    } else { left = 0; top = 0; }
    this.caret.style.transform = `translate(${left}px, ${top}px)`;
    // Pass the real character position in — the caret element itself moves
    // via CSS transform, never via top/left, so reading it back off the
    // caret's own offsetTop (as an earlier version did) always reports 0:
    // transforms don't affect offsetTop. That was the "jumps to the top on
    // every keystroke" bug — once scrolled down at all, 0 always looked like
    // it was above the fold.
    this.scrollCaretIntoView(top);
  }
  scrollCaretIntoView(caretTop){
    // Biased toward what's still ahead: stays put while the current line
    // still fits in the box (no premature scrolling), but as soon as the
    // caret would run past an edge, it pins the current line near the TOP
    // of the box instead of centering it — keeping only ~1 finished line
    // for continuity and handing the rest of the limited space to upcoming
    // lines, since those matter far more than ones already typed.
    const el = this.container;
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || (this.caret.offsetHeight * 1.3) || 24;
    const caretBottom = caretTop + (this.caret.offsetHeight || lineHeight);
    const viewTop = el.scrollTop;
    const viewBottom = viewTop + el.clientHeight;
    const edgeMargin = lineHeight * 0.15;
    const lookBack = lineHeight; // ~1 already-typed line stays visible above the current one, no more
    const smooth = prefersReducedMotion() ? 'auto' : 'smooth';
    if(caretBottom > viewBottom - edgeMargin || caretTop < viewTop + edgeMargin){
      el.scrollTo({ top: Math.max(0, caretTop - lookBack), behavior: smooth });
    }
  }
  addCheckpoint(data, silent){
    const { charIndex, wpm, label, good } = data;
    const wIdx = this.wordIndexForChar[charIndex];
    const anchor = (wIdx !== undefined && wIdx !== -1) ? this.wordEls[wIdx] : this.charEls[charIndex];
    if(!anchor) return;
    this.badgeData.push({ charIndex, wpm, label, good });
    const badge = document.createElement('div');
    badge.className = 'checkpoint-badge' + (good ? ' good' : '');
    badge.style.left = anchor.offsetLeft + 'px';
    badge.style.top = (anchor.offsetTop - 24) + 'px';
    const starSpan = good ? '<span class="cb-star">★ </span>' : '';
    const labelSpan = label ? `<span class="cb-label">${label}</span>` : '';
    badge.innerHTML = `${starSpan}${wpm}<small>wpm</small> ${labelSpan}`;
    this.container.appendChild(badge);
    this.badges.push(badge);
    if(!silent && !prefersReducedMotion()){
      badge.animate(
        [{ opacity:0, transform:'translateY(6px)' }, { opacity:1, transform:'translateY(0)' }],
        { duration:260, easing:'cubic-bezier(.2,.8,.2,1)' }
      );
    }
  }
  snapshot(upto){
    // What the first `upto` characters looked like (green / red) plus the checkpoint badges: an inline
    // edit rebuilds the spans from scratch and puts this back for whatever part of it is still valid.
    const states = [];
    for(let i = 0; i < upto; i++){
      const el = this.charEls[i];
      states.push(!el ? null : el.classList.contains('correct') ? 'correct'
        : el.classList.contains('partial') ? 'partial'
          : el.classList.contains('incorrect') ? 'incorrect' : null);
    }
    return { states, badges: this.badgeData.filter(b => b.charIndex < upto).map(b => ({ ...b })) };
  }
  restore(snap, keep, indexMap){
    const n = Math.min(keep, snap.states.length, this.charEls.length);
    for(let i = 0; i < n; i++){
      const displayIndex = indexMap ? indexMap[i] : i;
      if(snap.states[i] && this.charEls[displayIndex]) this.charEls[displayIndex].classList.add(snap.states[i]);
      this.refreshWord(displayIndex);
    }
    snap.badges.filter(b => b.charIndex < n).forEach(b => {
      this.addCheckpoint(indexMap ? { ...b, charIndex:indexMap[b.charIndex] } : b, true);
    });
  }
  setSelection(s, e){
    this.selEls.forEach(el => el.classList.remove('sel'));
    this.selEls = [];
    for(let i = s; i < e; i++){
      const el = this.charEls[i];
      if(el){ el.classList.add('sel'); this.selEls.push(el); }
    }
  }
  setMarks(ranges, live){
    // ranges: saved marks as [start, end) pairs; live: the mark currently being captured.
    // Overlaps are merged first so a word inside a marked sentence doesn't grow rounded caps mid-band.
    this.markedEls.forEach(el => el.classList.remove('mk', 'mk-s', 'mk-e', 'mk-live'));
    this.markedEls = [];
    const paint = (list, cls) => list.forEach(([s, e]) => {
      for(let i = s; i < e; i++){
        const el = this.charEls[i];
        if(!el) continue;
        el.classList.add(cls);
        if(i === s) el.classList.add('mk-s');
        if(i === e - 1) el.classList.add('mk-e');
        this.markedEls.push(el);
      }
    });
    paint(mergeRanges(ranges), 'mk');
    if(live) paint(mergeRanges([live]), 'mk-live');
  }
  setMasks(active, soon, live, hinted){
    // active: masks hidden behind tape this run. soon: masks made this run (already typed): dotted underline.
    // live: the mask span currently being captured. hinted: masked indexes showing a faint hint.
    this.maskedEls.forEach(el => el.classList.remove('masked', 'ms-s', 'ms-e', 'soon', 'soon-live', 'hint'));
    this.maskedEls = [];
    const paint = (list, cls, caps) => list.forEach(([s, e]) => {
      for(let i = s; i < e; i++){
        const el = this.charEls[i];
        if(!el) continue;
        el.classList.add(cls);
        if(caps){
          if(i === s) el.classList.add('ms-s');
          if(i === e - 1) el.classList.add('ms-e');
        }
        this.maskedEls.push(el);
      }
    });
    paint(mergeRanges(active), 'masked', true);
    paint(mergeRanges(soon), 'soon', false);
    if(live) paint(mergeRanges([live]), 'soon-live', false);
    if(hinted) hinted.forEach(i => { const el = this.charEls[i]; if(el && el.classList.contains('masked')) el.classList.add('hint'); });
  }
  setComposing(idx, on){
    if(this.composingEl){ this.composingEl.classList.remove('composing'); this.composingEl = null; }
    if(on){
      const el = this.charEls[idx];
      if(el){ el.classList.add('composing'); this.composingEl = el; }
    }
  }
  strike(idx, correct, typedChar, quality = correct ? 1 : 0){
    // The "stamp": a big, blurred copy of the glyph falls onto its slot — scale
    // 2.6 -> 1 with a tiny squash on impact — while its drop-shadow tightens from
    // far/soft to nothing. It's an overlay ghost (not a transform on the real
    // character) because inline text can't be transformed, and because the real
    // layout, caret math and scroll logic must stay untouched.
    if(prefersReducedMotion()) return;
    const el = this.charEls[idx];
    if(!el || el.classList.contains('space')) return;
    if(!correct && el.classList.contains('masked')) return; // don't leak the answer
    if(prefersSlowUpdates()){
      if(this.slowStrikeEl) this.slowStrikeEl.classList.remove('slow-stamp');
      el.classList.add('slow-stamp');
      this.slowStrikeEl = el;
      return;
    }
    if(typeof this.container.animate !== 'function') return;
    this.cancelStrike(idx);
    const c = this.container;
    const cr = c.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const ghost = document.createElement('span');
    ghost.className = 'strike-ghost ' + (correct ? 'correct' : quality > 0 ? 'partial' : 'incorrect');
    ghost.textContent = typedChar === '\t' ? '⇥' : typedChar === '\n' ? '↵' : typedChar;
    ghost.style.left = (r.left - cr.left + c.scrollLeft) + 'px';
    ghost.style.top = (r.top - cr.top + c.scrollTop) + 'px';
    ghost.style.width = r.width + 'px';
    ghost.style.height = r.height + 'px';
    ghost.style.lineHeight = r.height + 'px';
    c.appendChild(ghost);
    el.classList.add('landing'); // hide the real glyph until the ghost has landed on it
    const sh = (getComputedStyle(c).getPropertyValue('--strike-shadow') || '').trim() || 'rgba(0,0,0,.35)';
    const tilt = correct ? 0 : quality > 0 ? -6 : -12; // a miss lands crooked
    const grayTheme = document.documentElement.dataset.theme === 'gray';
    const frames = grayTheme ? [
      { offset:0, opacity:0, transform:'translateY(-.08em) scaleY(.88)', textShadow:`0 .08em 0 ${sh}`, easing:'ease-out' },
      { offset:.42, opacity:1 },
      { offset:1, opacity:1, transform:'translateY(0) scaleY(1)', textShadow:'0 0 0 transparent' }
    ] : [
      { offset:0,   opacity:0, filter:'blur(3px)',   transform:`translateY(-.2em) scale(2.6) rotate(${tilt}deg)`, textShadow:`0 .6em .75em ${sh}`, easing:'cubic-bezier(.45,0,.9,.55)' },
      { offset:.3,  opacity:1 },
      { offset:.62, filter:'blur(0px)',   transform:'translateY(0) scale(1.06) rotate(0deg)',    textShadow:`0 .12em .2em ${sh}`,  easing:'ease-out' },
      { offset:.8,                        transform:'translateY(.03em) scale(.95) rotate(0deg)', textShadow:`0 .03em .05em ${sh}`, easing:'ease-out' },
      { offset:1,   opacity:1, filter:'blur(0px)', transform:'translateY(0) scale(1) rotate(0deg)',   textShadow:'0 0 0 transparent' }
    ];
    const anim = ghost.animate(frames, { duration:grayTheme ? 150 : 250, fill:'both' });
    const entry = { ghost, anim, el };
    this.strikes.set(idx, entry);
    const done = () => {
      if(this.strikes.get(idx) !== entry) return; // a newer strike on this char owns it now
      this.strikes.delete(idx);
      ghost.remove();
      el.classList.remove('landing');
    };
    anim.onfinish = done;
    anim.oncancel = done;
  }
  cancelStrike(idx){
    const s = this.strikes.get(idx);
    if(!s) return;
    this.strikes.delete(idx);
    s.anim.onfinish = s.anim.oncancel = null;
    s.anim.cancel();
    s.ghost.remove();
    s.el.classList.remove('landing');
  }
  reveal(){
    // Words rise in with a short stagger when typing starts.
    // capped so even a long lesson is fully visible within about half a second.
    if(prefersReducedMotion() || typeof this.container.animate !== 'function') return;
    this.wordEls.forEach((w, i) => {
      w.animate(
        [{ opacity:0, transform:'translateY(.45em)' }, { opacity:1, transform:'translateY(0)' }],
        { duration:380, delay:Math.min(i*16, 480), easing:'cubic-bezier(.2,.8,.2,1)', fill:'backwards' }
      );
    });
  }
  popWord(charIdx){
    const wIdx = this.wordIndexForChar[charIdx];
    if(wIdx === undefined || wIdx === -1 || prefersReducedMotion()) return;
    const el = this.wordEls[wIdx];
    el.animate([{ transform:'scale(1)' }, { transform:'scale(1.04)' }, { transform:'scale(1)' }], { duration:180, easing:'ease-out' });
  }
  shake(){
    if(prefersReducedMotion()) return;
    this.container.animate(
      [{ transform:'translateX(0)' }, { transform:'translateX(-3px)' }, { transform:'translateX(3px)' }, { transform:'translateX(0)' }],
      { duration:160, easing:'ease-in-out' }
    );
  }
}

/* ---------------------------- keyboard layout + view ---------------------------- */
const KEY_ROWS = [
  [
    {k:'`', s:'~', finger:'pinky', hand:'left'},
    {k:'1', s:'!', finger:'pinky', hand:'left'},
    {k:'2', s:'@', finger:'ring', hand:'left'},
    {k:'3', s:'#', finger:'middle', hand:'left'},
    {k:'4', s:'$', finger:'index', hand:'left'},
    {k:'5', s:'%', finger:'index', hand:'left'},
    {k:'6', s:'^', finger:'index', hand:'right'},
    {k:'7', s:'&', finger:'index', hand:'right'},
    {k:'8', s:'*', finger:'middle', hand:'right'},
    {k:'9', s:'(', finger:'ring', hand:'right'},
    {k:'0', s:')', finger:'pinky', hand:'right'},
    {k:'-', s:'_', finger:'pinky', hand:'right'},
    {k:'=', s:'+', finger:'pinky', hand:'right'},
    {k:'Backspace', finger:'pinky', hand:'right', action:true, w:1.6, label:'⌫'}
  ],
  [
    {k:'Tab', finger:'pinky', hand:'left', action:true, w:1.4, label:'tab'},
    {k:'q', finger:'pinky', hand:'left'},
    {k:'w', finger:'ring', hand:'left'},
    {k:'e', finger:'middle', hand:'left'},
    {k:'r', finger:'index', hand:'left'},
    {k:'t', finger:'index', hand:'left'},
    {k:'y', finger:'index', hand:'right'},
    {k:'u', finger:'index', hand:'right'},
    {k:'i', finger:'middle', hand:'right'},
    {k:'o', finger:'ring', hand:'right'},
    {k:'p', finger:'pinky', hand:'right'},
    {k:'[', s:'{', finger:'pinky', hand:'right'},
    {k:']', s:'}', finger:'pinky', hand:'right'},
    {k:'\\', s:'|', finger:'pinky', hand:'right', w:1.2}
  ],
  [
    {k:'CapsLock', finger:'pinky', hand:'left', action:true, w:1.7, label:'caps'},
    {k:'a', finger:'pinky', hand:'left'},
    {k:'s', finger:'ring', hand:'left'},
    {k:'d', finger:'middle', hand:'left'},
    {k:'f', finger:'index', hand:'left'},
    {k:'g', finger:'index', hand:'left'},
    {k:'h', finger:'index', hand:'right'},
    {k:'j', finger:'index', hand:'right'},
    {k:'k', finger:'middle', hand:'right'},
    {k:'l', finger:'ring', hand:'right'},
    {k:';', s:':', finger:'pinky', hand:'right'},
    {k:"'", s:'"', finger:'pinky', hand:'right'},
    {k:'Enter', finger:'pinky', hand:'right', action:true, w:1.9, label:'enter'}
  ],
  [
    {k:'ShiftLeft', finger:'pinky', hand:'left', action:true, w:2.2, label:'shift'},
    {k:'z', finger:'pinky', hand:'left'},
    {k:'x', finger:'ring', hand:'left'},
    {k:'c', finger:'middle', hand:'left'},
    {k:'v', finger:'index', hand:'left'},
    {k:'b', finger:'index', hand:'left'},
    {k:'n', finger:'index', hand:'right'},
    {k:'m', finger:'index', hand:'right'},
    {k:',', s:'<', finger:'middle', hand:'right'},
    {k:'.', s:'>', finger:'ring', hand:'right'},
    {k:'/', s:'?', finger:'pinky', hand:'right'},
    {k:'ShiftRight', finger:'pinky', hand:'right', action:true, w:2.4, label:'shift'}
  ],
  [
    {k:'ControlLeft', finger:'thumb', hand:'left', action:true, w:1.3, label:'ctrl'},
    {k:'AltLeft', finger:'thumb', hand:'left', action:true, w:1.1, label:'alt'},
    {k:' ', finger:'thumb', hand:'both', w:6.4, label:''},
    {k:'AltRight', finger:'thumb', hand:'right', action:true, w:1.1, label:'alt'},
    {k:'ControlRight', finger:'thumb', hand:'right', action:true, w:1.3, label:'ctrl'}
  ]
];

// Combining marks -> the US-International dead key that produces them (a hint, not a requirement).
const DEAD_KEYS = { '\u0301':"'", '\u0300':'`', '\u0308':'"', '\u0303':'~', '\u0302':'^' };

class KeyboardView{
  constructor(container){
    this.container = container;
    this.baseMap = {};
    this.shiftMap = {};
    this.spaceEl = null;
    this.leftShiftEl = null;
    this.rightShiftEl = null;
    this.nextEl = null;
    this.nextShiftEl = null;
    this._build();
  }
  _build(){
    this.container.innerHTML = '';
    KEY_ROWS.forEach(row=>{
      const rowEl = document.createElement('div');
      rowEl.className = 'krow';
      row.forEach(def=>{
        const keyEl = document.createElement('div');
        keyEl.className = 'key' + (def.action ? ' action' : '');
        keyEl.style.flexGrow = String(def.w || 1);
        keyEl.dataset.finger = def.finger;
        keyEl.dataset.hand = def.hand || '';
        keyEl.textContent = def.label !== undefined ? def.label : def.k.toUpperCase();
        if(def.k === ' '){ keyEl.textContent = ''; this.spaceEl = keyEl; }
        if(def.label === 'shift' && def.hand === 'left') this.leftShiftEl = keyEl;
        if(def.label === 'shift' && def.hand === 'right') this.rightShiftEl = keyEl;
        if(!def.action){
          this.baseMap[def.k] = keyEl;
          if(def.s) this.shiftMap[def.s] = keyEl;
        }
        rowEl.appendChild(keyEl);
      });
      this.container.appendChild(rowEl);
    });
  }
  resolve(ch, stage){
    if(ch === ' ') return { el:this.spaceEl, shift:false };
    if(!ch) return null;
    if(this.baseMap[ch]) return { el:this.baseMap[ch], shift:false };
    const lower = ch.toLowerCase();
    if(lower !== ch && this.baseMap[lower]) return { el:this.baseMap[lower], shift:true };
    if(this.shiftMap[ch]) return { el:this.shiftMap[ch], shift:true };
    // Accented letters (á ñ ü …): point at the dead key first (US-International style), then the
    // base letter. stage === 'base' means the dead key is already down.
    const nfd = ch.normalize ? ch.normalize('NFD') : ch;
    if(nfd.length > 1 && nfd !== ch){
      const base = nfd[0], dead = DEAD_KEYS[nfd.slice(1)];
      if(stage === 'base' || !dead) return this.resolve(base);
      return this.resolve(dead);
    }
    return null;
  }
  highlightNext(ch, stage){
    this.clearNext();
    const r = this.resolve(ch, stage);
    if(!r || !r.el) return;
    r.el.classList.add('next');
    this.nextEl = r.el;
    if(r.shift){
      const shiftEl = r.el.dataset.hand === 'left' ? this.rightShiftEl : this.leftShiftEl;
      if(shiftEl){ shiftEl.classList.add('next-shift'); this.nextShiftEl = shiftEl; }
    }
  }
  clearNext(){
    if(this.nextEl) this.nextEl.classList.remove('next');
    if(this.nextShiftEl) this.nextShiftEl.classList.remove('next-shift');
    this.nextEl = null; this.nextShiftEl = null;
  }
  flashPressed(ch, correct, quality = correct ? 1 : 0){
    const r = this.resolve(ch, 'base');
    if(!r || !r.el) return;
    const el = r.el;
    el.classList.add('pressed');
    if(!correct) el.classList.add(quality > 0 ? 'partial-press' : 'error-press');
    setTimeout(()=>{ el.classList.remove('pressed','partial-press','error-press'); }, 110);
  }
}

/* ---------------------------- stats view ---------------------------- */
class StatsView{
  constructor(els){ this.els = els; this.lastWpm = 0; }
  reset(){
    this.els.wpm.textContent = '0';
    this.els.acc.textContent = '100%';
    this.els.time.textContent = '0:00';
    this.els.errors.textContent = '0';
    this.els.position.textContent = '0/0';
    this.els.modeSplit.textContent = '— / —';
    this.els.remaining.textContent = '—';
    this.lastWpm = 0;
  }
  update(stats, timing){
    this.els.wpm.textContent = String(stats.wpm);
    this.els.acc.textContent = stats.accuracy + '%';
    this.els.time.textContent = formatTime(stats.elapsedMs);
    this.els.errors.textContent = String(stats.errors);
    this.els.modeSplit.textContent = timing.typingPercent === null
      ? '— / —'
      : `${timing.typingPercent}% / ${timing.readingPercent}%`;
    this.els.modeSplit.title = timing.engagedMs > 0
      ? `Typing ${formatTime(stats.elapsedMs)} · reading ${formatTime(timing.readingMs)}`
      : 'Typing time compared with time spent in Command mode';
    this.els.remaining.textContent = timing.remainingMs === null ? '—' : formatTime(timing.remainingMs);
    this.els.remaining.title = timing.remainingMs === 0
      ? 'Lesson complete'
      : timing.estimateWpm
      ? `Estimated at ${timing.estimateWpm} wpm; excludes reading and pauses`
      : 'Type a little or complete a lesson to establish a pace estimate';
    if(stats.wpm > this.lastWpm && !prefersReducedMotion()){
      this.els.wpm.animate([{transform:'scale(1)'},{transform:'scale(1.16)'},{transform:'scale(1)'}], {duration:220, easing:'ease-out'});
    }
    this.lastWpm = stats.wpm;
  }
  updatePosition(pos, length){ this.els.position.textContent = `${pos}/${length}`; }
}

/* ---------------------------- confetti ---------------------------- */
function spawnConfetti(container){
  if(prefersReducedMotion()) return;
  const colors = ['var(--brass)','var(--moss)','var(--ribbon)','var(--pinky)','var(--ring)'];
  for(let i=0;i<26;i++){
    const p = document.createElement('div');
    p.className = 'confetti-piece';
    p.style.left = (50 + (Math.random()*46-23)) + '%';
    p.style.background = colors[i % colors.length];
    container.appendChild(p);
    const dx = Math.random()*160-80;
    const rot = Math.random()*720-360;
    const dur = 850 + Math.random()*450;
    const anim = p.animate(
      [{ transform:'translate(0,0) rotate(0deg)', opacity:1 },
       { transform:`translate(${dx}px, 240px) rotate(${rot}deg)`, opacity:0 }],
      { duration:dur, easing:'cubic-bezier(.2,.6,.4,1)' }
    );
    anim.onfinish = () => p.remove();
  }
}

/* =========================================================================
   APP CONTROLLER
   ========================================================================= */
const App = {
  bus: new EventTarget(), // stable, app-level event bus for external hooks (see PUBLIC API)
  sound: new SoundEngine(),
  engine: null,
  textView: null,
  keyboardView: null,
  statsView: null,
  customLessons: [],
  identity: null,
  sessionIdentity: null,
  achievements: null,
  badgeAnnouncementTimer: null,
  sessionLessonChanges: new Set(),
  runStartedAt: null,
  runStartedPerf: null,
  runCheckpoints: [],
  runPauses: [],
  completedLessonRun: null,
  activeRunPause: null,
  staticPackCourses: [], // courses fetched from ./lessons/*.json — see fetchStaticPacks()
  staticPackMarks: [],   // default marks fetched from the same static lesson directory
  staticPeerStats: [],   // stats snapshots discovered alongside static lessons
  strokeAtlasCache: null,
  communityPeers: [],
  communityLeaderboardMetric: 'wpm',
  state: 'idle', // idle | ready | running | paused | finished
  pauseReason: null, // 'command' | 'edit' | 'blur' | 'window' | 'hidden' | 'idle'
  commandMode: false,
  pendingCommand: '',
  commandTimer: null,
  pendingDeletions: [],
  lastKeyAt: 0,      // performance.now() of the last keystroke, for the idle watchdog
  shadowValue: '',   // what the hidden input should currently contain
  marks: [],         // saved annotations: { id, kind:'mark'|'mask', lessonId, lessonTitle, course, text, start, end, createdAt, attempts?, clean? }
  deletedLessons: new Set(),
  exportSelection: new Set(),
  lessonExportFormat: 'json',
  importConflict: null, // pending { info, resolve, previousFocus } while the import dialog is open
  importing: false,     // one file import at a time (each conflict waits for a click)
  importingStats: false,
  markRanges: [],    // the current lesson's marks, resolved to { id, s, e }
  maskRanges: [],    // masks that are ACTIVE this run (hidden behind tape)
  soonRanges: [],    // masks created during this run: already typed, they take effect next run
  maskSet: new Set(),   // character indexes currently hidden behind tape
  freshMasks: new Set(),// ids of masks created during this run
  maskSlips: new Set(), // masked character indexes you got wrong (or needed a hint for) this run
  maskMiss: new Map(),  // masked index -> wrong guesses so far
  hinted: new Set(),    // masked indexes showing a faint hint
  masksOn: true,        // pref: actually hide masked passages
  figuresOn: true,      // legacy pref: show the floating media deck
  mediaDeckSlides: [],  // media active at the current caret position or held by a video cue
  mediaDeckIndex: 0,
  mediaDeckKey: '',
  mediaDeckHeldMarkId: null,
  mediaDeckHideTimer: null,
  mediaDeckCollapsed: false,
  figureFocusActive: false, // stage moved to the PiP and figure deck moved to the main stage
  figureTransitioning: false, // a view transition is currently morphing the swap
  mediaMarkId: null,    // mark currently open in the figure editor
  mediaPendingSrc: '',  // data URL chosen from a file but not added yet
  mediaReturnToMarks: false,
  captures: { mark:null, mask:null }, // one open span per shortcut family: { start }. Both can be open at once.
  deletionSelection: null,
  pillTimers: { mark:null, mask:null, edit:null },
  editing: false,    // template editing mode is active
  editStart: null,   // what the run looked like when the edit began: { text, pos, typed, wasState, states, badges }
  overrides: {},     // visitor's edits to built-in / static-pack lessons: lessonId -> text
  lessonIdAliases: {}, // source lesson id -> visitor-selected id for static lessons
  templateUndo: [],
  templateRedo: [],
  editRenderFrame: null,
  positions: {},     // unfinished cursor positions: lessonId -> { position, text }
  sessionLessonVisits: new Set(),
  lessonIntro: false,
  _editShown: '',    // the text currently drawn while editing
  _vx: null,         // remembered column for repeated Up / Down
  _lines: null,      // cached visible line geometry while editing
  _drag: null,       // mouse selection in progress
  composing: false,  // a dead key / IME composition is open in the typing field
  escapeCommands: true, // when enabled, Escape enters command mode and handles app Escape actions
  shortcutsCollapsed: false, // pref: hide the Shortcuts list so Courses gets the full drawer height
  collapsedCourses: new Set(),
  searchCollapsedCourses: new Set(),
  courseSearchQuery: '',
  courseSequence: [],
  keyboardHidden: true,
  currentLesson: null,
  currentCourseTitle: '',
  lessonMilestones: [],
  activeMilestone: -1,
  lessonTypedPositions: new Set(),
  lessonMilestoneProgress: [],
  timerHandle: null,
  readingTimeMs: 0,
  readingStartedAt: null,
  globalAvgWpm: null,
  baseTheme: 'system',
  grayscaleTheme: false,
  soundKeyAnimationTimer: null,
  dom: {},

  async init(){
    Storage.migrateLegacyData();
    this.identity = await Storage.loadOrCreateIdentity();
    if(this.identity.previousUserId && this.identity.persistent !== false){
      if(Storage.reassignRunHistoryUserId(this.identity.previousUserId, this.identity.userId)){
        delete this.identity.previousUserId;
        Storage.saveIdentity(this.identity);
      }
    }
    this.sessionIdentity = Storage.loadOrCreateSessionId();
    this.sessionLessonChanges = new Set(Storage.loadSessionLessonChanges(this.sessionIdentity.sessionId));
    this.customLessons = Storage.loadLessons();
    const prefs = Storage.loadPrefs();
    this.marks = Storage.loadMarks().map(m => {
      if(!m || typeof m !== 'object') return m;
      if(!Array.isArray(m.media)) return m;
      const media = normalizeMediaList(m.media, m.text);
      const next = { ...m };
      if(media.length) next.media = media; else delete next.media;
      return next;
    });
    this.deletedLessons = new Set(Storage.loadDeletedLessons());
    this.overrides = Storage.loadOverrides();
    this.lessonIdAliases = Storage.loadLessonIdAliases();
    this.positions = Storage.loadPositions();
    try{
      const visits = JSON.parse(sessionStorage.getItem(SESSION_VISITS_KEY) || '[]');
      if(Array.isArray(visits)) this.sessionLessonVisits = new Set(visits);
    }catch(e){ /* sessionStorage may be unavailable in private or embedded contexts */ }
    this.masksOn = prefs.masksOn !== false;
    this.figuresOn = prefs.figuresOn !== false;
    this.mediaDeckCollapsed = prefs.mediaDeckCollapsed === true;
    this.escapeCommands = prefs.escapeCommands !== false;
    this.keyboardHidden = prefs.keyboardHidden !== false;
    this.shortcutsCollapsed = prefs.shortcutsCollapsed === true;
    this.collapsedCourses = new Set(
      Array.isArray(prefs.collapsedCourses) ? prefs.collapsedCourses.map(courseKey).filter(Boolean) : []
    );
    this.courseSequence = Array.isArray(prefs.courseSequence)
      ? Array.from(new Set(prefs.courseSequence.map(courseKey).filter(Boolean)))
      : [];

    this.dom = {
      menuBtn: qs('#menuBtn'), drawer: qs('#drawer'), drawerScrim: qs('#drawerScrim'), drawerCloseBtn: qs('#drawerCloseBtn'),
      shortcutPanel: qs('.shortcut-panel'), shortcutToggle: qs('#shortcutToggle'), shortcutHint: qs('#shortcutHint'),
      courseList: qs('#courseList'), courseSearch: qs('#courseSearch'), courseSearchEmpty: qs('#courseSearchEmpty'), newLessonBtn: qs('#newLessonBtn'),
      globalLessonProgressValue: qs('#globalLessonProgressValue'), globalLessonProgressTrack: qs('#globalLessonProgressTrack'),
      globalLessonProgressFill: qs('#globalLessonProgressFill'),
      lessonBestWpm: qs('#lessonBestWpm'), lessonBestAccuracy: qs('#lessonBestAccuracy'),
      lessonCompletedRuns: qs('#lessonCompletedRuns'), lessonStatsEmpty: qs('#lessonStatsEmpty'),
      lessonTitle: qs('#lessonTitle'), courseTag: qs('#courseTag'), lessonGoal: qs('#lessonGoal'),
      lessonMilestones: qs('#lessonMilestones'), lessonMilestoneCurrent: qs('#lessonMilestoneCurrent'),
      lessonMilestoneCount: qs('#lessonMilestoneCount'), lessonMilestoneTitle: qs('#lessonMilestoneTitle'),
      lessonMilestoneSteps: qs('#lessonMilestoneSteps'), previousMilestoneBtn: qs('#previousMilestoneBtn'),
      nextMilestoneBtn: qs('#nextMilestoneBtn'),
      copyLessonTextBtn: qs('#copyLessonTextBtn'),
      escapeSwitch: qs('#escapeSwitch'),
      globalStats: qs('#globalStats'), globalWpm: qs('#gStatWpm'), globalAcc: qs('#gStatAcc'), globalRuns: qs('#gStatRuns'),
      badgeCount: qs('#badgeCount'), badgeList: qs('#badgeList'), badgeCurrentStreak:qs('#badgeCurrentStreak'),
      badgeBestStreak:qs('#badgeBestStreak'), badgeChallengeForm: qs('#badgeChallengeForm'),
      badgeChallengeCharacters: qs('#badgeChallengeCharacters'), badgeAnnouncement: qs('#badgeAnnouncement'),
      badgeFragmentCount:qs('#badgeFragmentCount'), badgeUnvisitedFragments:qs('#badgeUnvisitedFragments'),
      badgeFragmentTrack:qs('#badgeFragmentTrack'), badgeFragmentFill:qs('#badgeFragmentFill'),
      badgePersonalFragmentCount:qs('#badgePersonalFragmentCount'), badgeFrontierCount:qs('#badgeFrontierCount'),
      badgeStrokeClaimCount:qs('#badgeStrokeClaimCount'),
      badgeAccentCount:qs('#badgeAccentCount'), badgeAccentTrack:qs('#badgeAccentTrack'),
      badgeAccentFill:qs('#badgeAccentFill'), badgeAccentGlyphs:qs('#badgeAccentGlyphs'),
      badgeStrokeProfiles:qs('#badgeStrokeProfiles'), badgeStrokeList:qs('#badgeStrokeList'),
      userIdCopyBtn: qs('#userIdCopyBtn'), userIdValue: qs('#userIdValue'), userIdRegenerateBtn: qs('#userIdRegenerateBtn'),
      soundBtn: qs('#soundBtn'), themeBtn: qs('#themeBtn'),
      resetLocalDataToolBtn: qs('#resetLocalDataToolBtn'),
      restartBtn: qs('#restartBtn'), typeBtn: qs('#typeBtn'),
      textDisplay: qs('#textDisplay'), caret: qs('#caret'), startCue: qs('#startCue'), startCueText: qs('#startCueText'),
      captureInput: qs('#captureInput'),
      textShell: qs('#textShell'), readyPill: qs('#readyPill'), startCueSub: qs('#startCueSub'),
      stageWrap: qs('.stage-wrap'), stage: qs('#stage'),
      stagePip: qs('#stagePip'), stagePipBody: qs('#stagePipBody'),
      markPill: qs('#markPill'), marksScrim: qs('#marksScrim'), marksCloseBtn: qs('#marksCloseBtn'),
      maskPill: qs('#maskPill'), maskToggleBtn: qs('#maskToggleBtn'), figuresToggleBtn: qs('#figuresToggleBtn'),
      marksList: qs('#marksList'), marksCopyBtn: qs('#marksCopyBtn'), marksPracticeBtn: qs('#marksPracticeBtn'),
      marksExportBtn: qs('#marksExportBtn'), marksImportBtn: qs('#marksImportBtn'), marksImportFileInput: qs('#marksImportFileInput'),
      marksOpenBtn: qs('#marksOpenBtn'), marksCount: qs('#marksCount'),
      mediaDeck: qs('#mediaDeck'), mediaDeckCount: qs('#mediaDeckCount'),
      mediaDeckPrev: qs('#mediaDeckPrev'), mediaDeckNext: qs('#mediaDeckNext'),
      mediaDeckCollapse: qs('#mediaDeckCollapse'), mediaDeckBody: qs('#mediaDeckBody'),
      mediaDeckImage: qs('#mediaDeckImage'), mediaDeckVideo: qs('#mediaDeckVideo'), mediaDeckCaption: qs('#mediaDeckCaption'),
      mediaDeckFallback: qs('#mediaDeckFallback'),
      mediaScrim: qs('#mediaScrim'), mediaCloseBtn: qs('#mediaCloseBtn'), mediaDone: qs('#mediaDone'),
      mediaMarkText: qs('#mediaMarkText'), mediaList: qs('#mediaList'), mediaForm: qs('#mediaForm'),
      mediaType: qs('#mediaType'), mediaUrlLabel: qs('#mediaUrlLabel'), mediaUrl: qs('#mediaUrl'),
      mediaCaption: qs('#mediaCaption'), mediaAlt: qs('#mediaAlt'), mediaFile: qs('#mediaFile'),
      mediaFileField: qs('#mediaFileField'), mediaHint: qs('#mediaHint'),
      editPill: qs('#editPill'),
      statWpm: qs('#statWpm'), statAcc: qs('#statAcc'), statTime: qs('#statTime'), statErrors: qs('#statErrors'), statPosition: qs('#statPosition'), lessonProgressPct: qs('#lessonProgressPct'),
      statModeSplit: qs('#statModeSplit'), statRemaining: qs('#statRemaining'),
      typingDock: qs('.typing-dock'), keyboardToggleBtn: qs('#keyboardToggleBtn'), keyboardPanel: qs('#keyboardPanel'), keyboard: qs('#keyboard'),
      previousLessonBtn: qs('#previousLessonBtn'), nextLessonNavBtn: qs('#nextLessonNavBtn'), lessonNavPosition: qs('#lessonNavPosition'),
      modalScrim: qs('#modalScrim'), modalCloseBtn: qs('#modalCloseBtn'), modalTitle: qs('#modalTitle'), lessonForm: qs('#lessonForm'),
      actionModalScrim: qs('#actionModalScrim'), actionModalTitle: qs('#actionModalTitle'), actionModalMessage: qs('#actionModalMessage'),
      actionModalField: qs('#actionModalField'), actionModalLabel: qs('#actionModalLabel'), actionModalInput: qs('#actionModalInput'),
      actionModalClose: qs('#actionModalClose'), actionModalCancel: qs('#actionModalCancel'), actionModalConfirm: qs('#actionModalConfirm'),
      resetLocalDataBtn: qs('#resetLocalDataBtn'),
      lfTitle: qs('#lfTitle'), lfCourse: qs('#lfCourse'), lfOrder: qs('#lfOrder'), lfText: qs('#lfText'), lfWpm: qs('#lfWpm'), lfAcc: qs('#lfAcc'), lfCancel: qs('#lfCancel'),
      courseNames: qs('#courseNames'),
      completeOverlay: qs('#completeOverlay'), completeLessonTitle: qs('#completeLessonTitle'),
      completeWpm: qs('#completeWpm'), completeAcc: qs('#completeAcc'), completeTime: qs('#completeTime'),
      objectivesList: qs('#objectivesList'), retryBtn: qs('#retryBtn'), nextLessonBtn: qs('#nextLessonBtn'), closeCompleteBtn: qs('#closeCompleteBtn'),
      exportCompletedLessonBtn: qs('#exportCompletedLessonBtn'),
      confettiLayer: qs('#confettiLayer'),
      exportLessonsBtn: qs('#exportLessonsBtn'), exportAllLessonsBtn: qs('#exportAllLessonsBtn'),
      exportFreshCoursesBtn: qs('#exportFreshCoursesBtn'),
      selectAllLessonsBtn: qs('#selectAllLessonsBtn'), lessonExportJsonBtn: qs('#lessonExportJsonBtn'),
      lessonExportMarkdownBtn: qs('#lessonExportMarkdownBtn'),
      exportStatsBtn: qs('#exportStatsBtn'),
      exportAllStatsBtn: qs('#exportAllStatsBtn'),
      exportSessionLessonsBtn: qs('#exportSessionLessonsBtn'),
      importOtherStatsBtn: qs('#importOtherStatsBtn'), importOtherStatsFileInput: qs('#importOtherStatsFileInput'),
      communityDashboardBtn: qs('#communityDashboardBtn'), communityDashboard: qs('#communityDashboard'),
      communityDashboardClose: qs('#communityDashboardClose'),
      communityDashboardMetrics: qs('#communityDashboardMetrics'),
      communityDashboardAwards: qs('#communityDashboardAwards'),
      communityDashboardCoverage: qs('#communityDashboardCoverage'),
      communityDashboardInsights: qs('#communityDashboardInsights'),
      communityDashboardLeaderboard: qs('#communityDashboardLeaderboard'),
      communityDashboardPodium: qs('#communityDashboardPodium'),
      communityRankCaption: qs('#communityRankCaption'),
      communityPlayersCount: qs('#communityPlayersCount'),
      communityDashboardCourses: qs('#communityDashboardCourses'),
      communityDashboardLessons: qs('#communityDashboardLessons'),
      communityFossilCount: qs('#communityFossilCount'),
      communityStrokeProfiles:qs('#communityStrokeProfiles'),
      communityFirstStrokeList:qs('#communityFirstStrokeList'),
      communityStrokeMisses:qs('#communityStrokeMisses'),
      communityAccentSummary:qs('#communityAccentSummary'),
      communityAccentTrack:qs('#communityAccentTrack'),
      communityAccentFill:qs('#communityAccentFill'),
      communityAccentGlyphs:qs('#communityAccentGlyphs'),
      communityAccentLeader:qs('#communityAccentLeader'),
      communityRankTabs: qs('.community-rank-tabs'),
      importLessonsBtn: qs('#importLessonsBtn'), importFileInput: qs('#importFileInput'),
      importConflictScrim: qs('#importConflictScrim'), importConflictIntro: qs('#importConflictIntro'),
      importConflictBody: qs('#importConflictBody'), importConflictApplyAll: qs('#importConflictApplyAll'),
      importConflictSkip: qs('#importConflictSkip'), importConflictNew: qs('#importConflictNew'),
      importConflictUpdate: qs('#importConflictUpdate'),
    };

    this.achievements = Storage.loadBadges();
    if(!this.achievements.historyImported){
      const history = Storage.loadRunHistory().filter(run => run.completedAt && isRecord(run.stats));
      const historicalCorrect = history.reduce((total, run) => {
        const stats = run.stats;
        const correct = Number.isFinite(Number(stats.correctKeystrokes))
          ? Math.max(0, Math.floor(Number(stats.correctKeystrokes)))
          : Math.max(0, Math.floor(Number(stats.keystrokes) || 0) - Math.floor(Number(stats.errors) || 0));
        return total + correct;
      }, 0);
      this.achievements.correctCharacters = Math.max(this.achievements.correctCharacters, historicalCorrect);
      this.achievements.completedRuns = Math.max(this.achievements.completedRuns, history.length);
      this.achievements.historyImported = true;
      this.achievements = normalizeBadgeProgress(this.achievements);
      Storage.saveBadges(this.achievements);
    }
    this.dom.badgeChallengeCharacters.value = this.achievements.challengeCharacters;
    this.updateBadgeShelf();

    this.mediaDeckHome = this.dom.mediaDeck
      ? { parent: this.dom.mediaDeck.parentNode, nextSibling: this.dom.mediaDeck.nextSibling }
      : null;
    // Keep the invisible typing field outside .stage: the stage is reparented
    // into the PiP when a figure appears, and moving a focused field would blur
    // it (and auto-pause the clock).
    if(this.dom.captureInput && this.dom.stageWrap) this.dom.stageWrap.appendChild(this.dom.captureInput);
    this.textView = new TextView(this.dom.textDisplay, this.dom.caret);
    this.keyboardView = new KeyboardView(this.dom.keyboard);
    this.statsView = new StatsView({
      wpm:this.dom.statWpm, acc:this.dom.statAcc, time:this.dom.statTime, errors:this.dom.statErrors,
      position:this.dom.statPosition, modeSplit:this.dom.statModeSplit, remaining:this.dom.statRemaining
    });

    // Keep Solarized light/dark as the base theme; grayscale is an optional overlay.
    this.baseTheme = prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : 'system';
    this.grayscaleTheme = prefs.grayscaleTheme === true || prefs.theme === 'gray';
    this.applyTheme();
    if(prefs.theme === 'gray'){
      this.savePref('theme', this.baseTheme);
      this.savePref('grayscaleTheme', this.grayscaleTheme);
    }
    // sound
    if(prefs.sound === false) this.sound.enabled = false;
    this.updateSoundButton();
    this.applyKeyboardCollapsed();

    this.wireEvents();
    this.updateUserIdDisplay();
    this.updateMaskToggleBtn();
    this.updateFiguresToggleBtn();
    this.applyMediaDeckCollapsed();
    this.updateMarksCount();
    this.updateEscapeSwitch();
    this.applyShortcutCollapsed();
    this.updateGlobalStats();

    // Load the manifest before rendering or selecting the first lesson. The
    // default lesson may live in a static pack, and rendering first would
    // leave Firefox showing the built-in courses if the network is a little
    // slower than the old startup timeout.
    await this.fetchStaticPacks();
    this.strokeAtlasCache = null;
    this.updateStrokeSignals();

    const defaultPackLesson = this.findLesson(DEFAULT_LESSON_ID);
    const startId = prefs.lastLessonId;
    const startLesson = startId ? this.findLesson(startId) : null;
    const firstAvailable = this.getAllCourses()
      .flatMap(course => course.lessons.map(lesson => ({ lesson, courseTitle:course.title })))[0];
    const toLoad = startLesson || defaultPackLesson || firstAvailable;
    // Apply the collapsed-by-default behavior once, preserving later user toggles.
    if(prefs.courseCollapseVersion !== 1){
      const activeCourse = toLoad ? courseKey(toLoad.courseTitle) : '';
      this.collapsedCourses = new Set(
        this.getAllCourses().map(course => courseKey(course.title)).filter(key => key && key !== activeCourse)
      );
      this.savePref('collapsedCourses', Array.from(this.collapsedCourses));
      this.savePref('courseCollapseVersion', 1);
    }else if(toLoad && this.collapsedCourses.delete(courseKey(toLoad.courseTitle))){
      this.savePref('collapsedCourses', Array.from(this.collapsedCourses));
    }
    this.renderSidebar();
    if(toLoad) this.loadLesson(toLoad.lesson, toLoad.courseTitle);
    if(this.staticPackMarks.length) this.importMarks(this.staticPackMarks, { fresh:false, updateExisting:true });
  },

  /* ----- static lesson packs (git-managed files under ./lessons/) -----
     These are YOUR curated content: commit JSON or Markdown files under lessons/,
     list them in lessons/index.json, push, and every visitor sees them
     on next load — no code changes needed. If the fetch fails, the app just falls
     back to the built-in DEFAULT_COURSES above; nothing breaks. */
  async fetchStaticPacks(){
    this.staticPackMarks = [];
    this.staticPeerStats = [];
    try{
      const manifestUrl = new URL('lessons/index.json', document.baseURI);
      const res = await fetch(manifestUrl, { cache:'no-store' });
      if(!res.ok) throw new Error(`manifest request failed (${res.status})`);
      const files = await res.json();
      if(!Array.isArray(files)) throw new Error('manifest is not an array');
      const packs = await Promise.all(files.map(async (entry) => {
        const metadata = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
        const name = typeof entry === 'string' ? entry : metadata && metadata.name;
        if(typeof name !== 'string' || !name) return null;
        try{
          const packUrl = new URL(`lessons/${encodeURIComponent(name)}`, document.baseURI);
          const r = await fetch(packUrl, { cache:'no-store' });
          if(!r.ok) throw new Error(`request failed (${r.status})`);
          if(/\.(?:md|txt)$/i.test(name)){
            const source = await r.text();
            const bundle = parseMarkdownLessonBundle(source, name);
            if(bundle) return { lessons:bundle.lessons, marks:bundle.marks };
            const lesson = parseMarkdownLessonFile(source, name);
            if(metadata){
              if(typeof metadata.id === 'string' && metadata.id.trim()) lesson.id = metadata.id.trim();
              if(typeof metadata.title === 'string' && metadata.title.trim()) lesson.title = metadata.title.trim();
              if(typeof metadata.course === 'string' && metadata.course.trim()) lesson.course = metadata.course.trim();
              if(normalizeCourseId(metadata.courseId)) lesson.courseId = normalizeCourseId(metadata.courseId);
              const order = optionalOrder(metadata.order);
              const courseOrder = optionalOrder(metadata.courseOrder);
              const targetWPM = optionalInt(metadata.targetWPM, 5, 200);
              const targetAccuracy = optionalInt(metadata.targetAccuracy, 50, 100);
              if(order !== null) lesson.order = order;
              if(courseOrder !== null) lesson.courseOrder = courseOrder;
              if(targetWPM !== null) lesson.targetWPM = targetWPM;
              if(targetAccuracy !== null) lesson.targetAccuracy = targetAccuracy;
            }
            const courseId = normalizeCourseId(metadata && metadata.courseId);
            if(courseId) lesson.courseId = courseId;
            return { course:lesson.course, courseId, order:lesson.courseOrder, lessons:[lesson] };
          }
          const pack = await r.json();
          if(isRecord(pack) && pack.format === PEER_STATS_ARCHIVE_FORMAT){
            const { records, warnings } = normalizePeerStatsArchive(pack);
            warnings.forEach(warning => {
              console.info(`Pomoudying: skipped malformed stats sections in record ${warning.index} of "${name}": ${warning.sections.join(', ')}`);
            });
            return { peerStats:records };
          }
          const isStatsExport = isRecord(pack) && (
            (typeof pack.format === 'string' &&
              (pack.format.startsWith('pomoudying-user-stats.') ||
               pack.format.startsWith('studyping-user-stats.'))) ||
            (!pack.format && isRecord(pack.identity) && typeof pack.identity.userId === 'string' &&
              PEER_STATS_SECTIONS.some(section => Object.prototype.hasOwnProperty.call(pack, section)))
          );
          if(isStatsExport){
            try{
              const { record, warnings } = normalizePeerStatsExport(pack);
              if(warnings.length){
                console.info(`Pomoudying: skipped malformed stats sections in "${name}": ${warnings.join(', ')}`);
              }
              return { peerStats:[{ ...record, archiveFile:name }] };
            }catch(e){
              console.warn(`Pomoudying: unable to load stats archive "${name}" —`, e.message);
              return null;
            }
          }
          if(!pack || typeof pack !== 'object' ||
             (!Array.isArray(pack.lessons) && !Array.isArray(pack.marks))) return null;
          return pack;
        }catch(e){
          console.warn(`Pomoudying: unable to load "${name}" —`, e.message);
          return null;
        }
      }));
      this.staticPackCourses = packs.filter(p => p && Array.isArray(p.lessons)).map(p => ({
        title: p.course || 'More Lessons',
        courseId: normalizeCourseId(p.courseId),
        order: optionalOrder(p.order),
        lessons: p.lessons
          .filter(l => l && typeof l === 'object' && l.text && l.title)
          .map(l => {
            const course = l.course || p.course || 'More Lessons';
            const inheritedCourseId = courseKey(course) === courseKey(p.course || 'More Lessons')
              ? normalizeCourseId(p.courseId)
              : null;
            return {
              ...l,
              id: l.id || uid('pack'),
              course,
              ...(normalizeCourseId(l.courseId) || inheritedCourseId
                ? { courseId:normalizeCourseId(l.courseId) || inheritedCourseId }
                : {}),
              order: optionalOrder(l.order)
            };
          })
      }));
      this.staticPackMarks = packs
        .filter(p => p && Array.isArray(p.marks))
        .flatMap(p => p.marks);
      this.staticPeerStats = packs
        .filter(p => p && Array.isArray(p.peerStats))
        .flatMap(p => p.peerStats);
    }catch(e){
      this.staticPackCourses = [];
      this.staticPeerStats = [];
      console.info('Pomoudying: no static lesson packs loaded —', e.message);
    }
  },

  /* ----- data access ----- */
  withOverride(l){
    // Built-in and static-pack lessons are never mutated. Visitor edits and metadata
    // changes are stored by lesson id so marks and best scores stay attached.
    if(l.custom) return l;
    const ov = this.overrides[l.id];
    if(ov === undefined) return l;
    if(typeof ov === 'string') return { ...l, text:ov, milestones:undefined, edited:true, originalText:l.text };
    if(!ov || typeof ov !== 'object' || Array.isArray(ov)) return l;
    return {
      ...l,
      ...(typeof ov.text === 'string' ? { text:ov.text, milestones:undefined, edited:true, originalText:l.text } : {}),
      ...(typeof ov.title === 'string' ? { title:ov.title } : {}),
      ...(typeof ov.course === 'string' ? { course:ov.course } : {}),
      ...(normalizeCourseId(ov.courseId) ? { courseId:normalizeCourseId(ov.courseId) } : {}),
      ...(Number.isFinite(ov.targetWPM) ? { targetWPM:ov.targetWPM } : {}),
      ...(Number.isFinite(ov.targetAccuracy) ? { targetAccuracy:ov.targetAccuracy } : {}),
      ...(Number.isFinite(ov.order) ? { order:ov.order } : {}),
      ...(Number.isFinite(ov.courseOrder) ? { courseOrder:ov.courseOrder } : {}),
      metadataEdited: typeof ov.title === 'string' || typeof ov.course === 'string' ||
        normalizeCourseId(ov.courseId) !== null ||
        Number.isFinite(ov.targetWPM) || Number.isFinite(ov.targetAccuracy) ||
        Number.isFinite(ov.order) || Number.isFinite(ov.courseOrder)
    };
  },
  // One canonical entry per lesson id. Sources overlap on purpose — an export can be
  // dropped into lessons/ next to the pack it came from, and older imports are still
  // in localStorage — so the same id must never be rendered twice. Priority is
  // custom > static pack > built-in (the visitor's own copy wins), and within the
  // same tier the later source wins (a newly appended pack supersedes an older one).
  getCanonicalLessons(){
    const chosen = new Map();
    let order = 0;
    const consider = (kind, priority, raw, sourceCourseTitle, sourceCourseOrder = null, sourceCourseId = null) => {
      const sourceId = raw.id;
      const id = kind === 'custom' ? sourceId : (this.lessonIdAliases[sourceId] || sourceId);
      const source = id === sourceId ? raw : { ...raw, id };
      const lesson = this.withOverride(source);
      if(!lesson || !lesson.id) return;
      const matchingSourceCourse = courseKey(lesson.course || sourceCourseTitle) === courseKey(sourceCourseTitle);
      const entry = {
        kind, priority, raw, sourceId, lesson, sourceCourseTitle,
        courseTitle: lesson.course || sourceCourseTitle || 'My Lessons',
        sourceCourseId:matchingSourceCourse ? normalizeCourseId(sourceCourseId) : null,
        courseId:normalizeCourseId(lesson.courseId) ||
          (matchingSourceCourse ? normalizeCourseId(sourceCourseId) : null),
        courseOrder: lesson.courseOrder ?? sourceCourseOrder,
        order: order++
      };
      const previous = chosen.get(lesson.id);
      if(!previous || priority > previous.priority ||
         (priority === previous.priority && entry.order > previous.order)){
        chosen.set(lesson.id, entry);
      }
    };
    DEFAULT_COURSES.forEach(course => course.lessons.forEach(l => consider('builtin', 1, l, course.title, optionalOrder(course.order))));
    this.staticPackCourses.forEach(course => course.lessons.forEach(l => consider('static', 2, l, course.title, course.order, course.courseId)));
    this.customLessons.forEach(l => consider('custom', 3, l, l.course || 'My Lessons', optionalOrder(l.courseOrder)));
    return Array.from(chosen.values()).sort((a, b) => a.order - b.order);
  },
  getAllCourses(){
    const map = new Map();
    this.getCanonicalLessons().forEach(entry => {
      const lesson = entry.lesson;
      if(this.deletedLessons.has(lesson.id)) return;
      const title = lesson.course || entry.courseTitle || 'My Lessons';
      const key = title.toLowerCase();
      if(!map.has(key)) map.set(key, { title, courseId:entry.courseId || courseKey(title), order:entry.courseOrder, sourceOrder:entry.order, lessons:[] });
      const group = map.get(key);
      if(entry.courseId && (!group.courseId || group.courseId === courseKey(group.title))) group.courseId = entry.courseId;
      if(group.order === null && entry.courseOrder !== null) group.order = entry.courseOrder;
      group.lessons.push({ lesson, order:lesson.order ?? null, sourceOrder:entry.order });
    });
    return Array.from(map.values()).filter(c => c.lessons.length)
      .sort((a, b) => {
        const ai = this.courseSequence.indexOf(courseKey(a.title));
        const bi = this.courseSequence.indexOf(courseKey(b.title));
        if(ai >= 0 && bi >= 0) return ai - bi;
        if(ai >= 0) return -1;
        if(bi >= 0) return 1;
        return compareOrdered(a, b);
      })
      .map(course => ({
        title:course.title,
        courseId:course.courseId || courseKey(course.title),
        order:course.order,
        lessons:course.lessons
          .sort((a, b) => compareOrdered(a, b))
          .map(item => item.lesson)
      }));
  },
  findLesson(id){
    const entry = this.getCanonicalLessons().find(e => e.lesson.id === id);
    if(!entry || this.deletedLessons.has(entry.lesson.id)) return null;
    return { lesson:entry.lesson, courseTitle:entry.courseTitle };
  },
  findLessonEntry(id){
    // Unlike findLesson(), this also sees a deleted lesson and ignores the deletion:
    // an import of that id should resolve the conflict and can restore it.
    return this.getCanonicalLessons().find(e => e.lesson.id === id) || null;
  },

  /* ----- sidebar ----- */
  closeLessonMenu(menu){
    const menuList = Array.from(document.querySelectorAll('.lesson-menu-list, .course-menu-list'))
      .find(list => list.dataset.menuId === menu.dataset.menuId);
    if(menuList){
      menuList.hidePopover?.();
      menuList.classList.remove('open');
      menu.appendChild(menuList);
    }
    menu.classList.remove('open');
  },
  closeOpenLessonMenus(){
    this.dom.courseList.querySelectorAll('.lesson-menu.open, .course-menu.open').forEach(menu => this.closeLessonMenu(menu));
  },
  positionLessonMenu(menuList, trigger){
    const anchor = trigger.getBoundingClientRect();
    const gap = 4;
    const edge = 8;
    menuList.style.maxHeight = '';
    const { width, height } = menuList.getBoundingClientRect();
    const left = Math.max(edge, Math.min(anchor.right - width, window.innerWidth - width - edge));
    const spaceAbove = Math.max(0, anchor.top - gap - edge);
    const spaceBelow = Math.max(0, window.innerHeight - anchor.bottom - gap - edge);
    const placeBelow = height <= spaceBelow || spaceBelow >= spaceAbove;
    const availableHeight = placeBelow ? spaceBelow : spaceAbove;
    menuList.style.maxHeight = `${availableHeight}px`;
    const fittedHeight = menuList.getBoundingClientRect().height;
    const top = placeBelow ? anchor.bottom + gap : anchor.top - fittedHeight - gap;
    menuList.style.left = `${left}px`;
    menuList.style.top = `${Math.max(edge, Math.min(top, window.innerHeight - fittedHeight - edge))}px`;
  },
  renderSidebar(){
    this.closeOpenLessonMenus();
    const courses = this.getAllCourses();
    const stats = Storage.loadStats();
    this.dom.courseList.innerHTML = '';
    this.dom.courseNames.innerHTML = '';
    const seenCourseNames = new Set();
    courses.forEach((course, courseIndex) => {
      if(!seenCourseNames.has(course.title)){
        seenCourseNames.add(course.title);
        const opt = document.createElement('option');
        opt.value = course.title;
        this.dom.courseNames.appendChild(opt);
      }
      const group = document.createElement('div');
      group.className = 'course-group';
      group.draggable = true;
      group.dataset.courseDrag = course.title;
      const collapsed = this.collapsedCourses.has(courseKey(course.title));
      const head = document.createElement('div');
      head.className = 'course-head';
      head.dataset.courseToggle = course.title;
      const h3 = document.createElement('h3');
      h3.textContent = course.title;
      const listId = `course-lessons-${slugify(course.title)}-${courseIndex}`;
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'course-toggle';
      toggle.dataset.courseToggle = course.title;
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.setAttribute('aria-controls', listId);
      toggle.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${course.title}`);
      toggle.title = `${collapsed ? 'Expand' : 'Collapse'} ${course.title}`;
      toggle.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg>';
      const summary = document.createElement('div');
      summary.className = 'course-summary';
      summary.dataset.courseSummary = course.title;
      const summaryText = document.createElement('span');
      summaryText.className = 'course-summary-text';
      const courseIdButton = document.createElement('button');
      courseIdButton.type = 'button';
      courseIdButton.className = 'course-id-copy';
      courseIdButton.title = 'Click to copy course ID';
      const summaryStats = document.createElement('span');
      summaryStats.className = 'course-summary-stats';
      summaryText.append(courseIdButton, document.createTextNode(' · '), summaryStats);
      const progress = document.createElement('span');
      progress.className = 'course-progress';
      progress.setAttribute('role', 'progressbar');
      progress.setAttribute('aria-valuemin', '0');
      progress.setAttribute('aria-valuemax', String(course.lessons.length));
      const progressFill = document.createElement('span');
      progressFill.className = 'course-progress-fill';
      progress.appendChild(progressFill);
      summary.append(summaryText, progress);
      const headActions = document.createElement('div');
      headActions.className = 'course-head-actions';
      const courseMenu = document.createElement('span');
      courseMenu.className = 'course-menu';
      courseMenu.dataset.menuId = `course-${courseIndex}`;
      const courseMenuTrigger = document.createElement('button');
      courseMenuTrigger.type = 'button';
      courseMenuTrigger.className = 'course-menu-trigger';
      courseMenuTrigger.title = `Actions for ${course.title}`;
      courseMenuTrigger.setAttribute('aria-label', `Actions for ${course.title}`);
      courseMenuTrigger.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4" cy="10" r="1.25"/><circle cx="10" cy="10" r="1.25"/><circle cx="16" cy="10" r="1.25"/></svg>';
      courseMenu.appendChild(courseMenuTrigger);
      const courseMenuList = document.createElement('span');
      courseMenuList.className = 'course-menu-list';
      courseMenuList.setAttribute('popover', 'manual');
      courseMenuList.dataset.menuId = courseMenu.dataset.menuId;
      courseMenuList.dataset.courseTitle = course.title;
      const courseActions = [
        ['select-course', course.lessons.every(lesson => this.exportSelection.has(lesson.id)) ? 'Unselect all lessons' : 'Select all lessons', ''],
        ['new-course-lesson', 'New lesson', ''],
        ['edit-course-id', 'Edit course ID', ''],
        ['generate-course-id', 'Generate course ID', ''],
        ['rename-course', 'Rename course', ''],
        ['delete-course', 'Delete course', 'danger']
      ];
      courseActions.forEach(([action, label, className]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `course-menu-action ${className}`.trim();
        button.dataset.action = action;
        button.textContent = label;
        courseMenuList.appendChild(button);
      });
      courseMenu.appendChild(courseMenuList);
      headActions.appendChild(courseMenu);
      head.append(toggle, h3, summary, headActions);
      this.updateCourseSummary(summary, course, stats);
      group.appendChild(head);
      const lessonList = document.createElement('div');
      lessonList.className = 'course-lessons';
      lessonList.id = listId;
      lessonList.setAttribute('aria-hidden', String(collapsed));
      lessonList.inert = collapsed;
      const ul = document.createElement('ul');
      group.classList.toggle('collapsed', collapsed);
      course.lessons.forEach(lesson => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.className = 'lesson-item';
        btn.draggable = true;
        btn.dataset.id = lesson.id;
        if(this.currentLesson && this.currentLesson.id === lesson.id) btn.classList.add('active');
        const exportBox = document.createElement('input');
        exportBox.type = 'checkbox';
        exportBox.className = 'lesson-export';
        exportBox.checked = this.exportSelection.has(lesson.id);
        exportBox.dataset.exportId = lesson.id;
        exportBox.title = 'Select this lesson for export';
        exportBox.setAttribute('aria-label', `Select ${lesson.title} for export`);
        btn.appendChild(exportBox);
        const titleSpan = document.createElement('span');
        titleSpan.className = 'lt-title';
        titleSpan.textContent = lesson.title;
        titleSpan.title = lesson.title;
        const idCopy = document.createElement('span');
        idCopy.className = 'lesson-id-copy';
        idCopy.setAttribute('role', 'button');
        idCopy.tabIndex = 0;
        idCopy.dataset.lessonId = lesson.id;
        idCopy.title = 'Click to copy lesson ID';
        idCopy.setAttribute('aria-label', `Copy lesson ID ${lesson.id}`);
        idCopy.textContent = `${lesson.id}`;
        titleSpan.append(document.createTextNode(' '), idCopy);
        btn.appendChild(titleSpan);
        {
          const menu = document.createElement('span');
          menu.className = 'lesson-menu';
          menu.dataset.menuId = lesson.id;
          const trigger = document.createElement('span');
          trigger.className = 'lesson-menu-trigger';
          trigger.title = 'Lesson actions';
          trigger.setAttribute('role', 'button');
          trigger.tabIndex = 0;
          trigger.setAttribute('aria-label', `Actions for ${lesson.title}`);
          trigger.innerHTML = '<svg viewBox="0 0 20 20"><circle cx="4" cy="10" r="1.25"/><circle cx="10" cy="10" r="1.25"/><circle cx="16" cy="10" r="1.25"/></svg>';
          menu.appendChild(trigger);
          const menuList = document.createElement('span');
          menuList.className = 'lesson-menu-list';
          menuList.setAttribute('popover', 'manual');
          menuList.dataset.menuId = lesson.id;
          const rename = document.createElement('span');
          rename.className = 'lesson-menu-action';
          rename.dataset.action = 'rename';
          rename.textContent = 'Rename lesson';
          const duplicate = document.createElement('span');
          duplicate.className = 'lesson-menu-action';
          duplicate.dataset.action = 'duplicate';
          duplicate.textContent = 'Duplicate lesson';
          const assign = document.createElement('span');
          assign.className = 'lesson-menu-action';
          assign.dataset.action = 'assign-course';
          assign.textContent = 'Assign to course';
          const setOrder = document.createElement('span');
          setOrder.className = 'lesson-menu-action';
          setOrder.dataset.action = 'set-order';
          setOrder.textContent = 'Set lesson order';
          const editId = document.createElement('span');
          editId.className = 'lesson-menu-action';
          editId.dataset.action = 'edit-id';
          editId.textContent = 'Edit lesson ID';
          const generateId = document.createElement('span');
          generateId.className = 'lesson-menu-action';
          generateId.dataset.action = 'generate-id';
          generateId.textContent = 'Generate lesson ID';
          menuList.append(rename, duplicate, editId, generateId, assign, setOrder);
          // Restore only exists when an override is actually stored. Pack exports
          // can carry an `edited` flag of their own, but there is nothing to restore
          // until this browser has saved an edit.
          if(this.overrides[lesson.id] !== undefined){
            const restore = document.createElement('span');
            restore.className = 'lesson-menu-action';
            restore.dataset.action = 'restore';
            restore.textContent = 'Restore original';
            menuList.appendChild(restore);
          }
          const del = document.createElement('span');
          del.className = 'lesson-menu-action danger';
          del.dataset.action = 'delete';
          del.textContent = 'Delete lesson';
          menuList.appendChild(del);
          menu.appendChild(menuList);
          btn.appendChild(menu);
        }
        const best = lessonStatsFor(stats, lesson.id, this.lessonIdAliases);
        const bestWpm = isRecord(best) ? finiteStat(best.bestWpm ?? best.wpm) : null;
        if(bestWpm !== null && bestWpm > 0){
          const meta = document.createElement('span');
          meta.className = 'lesson-meta';
          meta.textContent = `★ ${bestWpm}`;
          btn.appendChild(meta);
        }
        li.appendChild(btn);
        ul.appendChild(li);
      });
      lessonList.appendChild(ul);
      group.appendChild(lessonList);
      this.dom.courseList.appendChild(group);
    });
    this.updateExportButton();
    this.applyCourseSearch();
    this.updateLessonNavigation();
    this.updateGlobalLessonProgress();
    this.updateLessonStats();
  },
  applyCourseSearch(){
    const query = this.dom.courseSearch.value.trim().toLowerCase();
    if(query !== this.courseSearchQuery){
      this.courseSearchQuery = query;
      this.searchCollapsedCourses.clear();
    }
    let visibleCourses = 0;
    this.dom.courseList.querySelectorAll('.course-group').forEach(group => {
      const courseTitle = group.querySelector('.course-head h3').textContent.toLowerCase();
      const key = courseKey(courseTitle);
      const courseMatches = query && courseTitle.includes(query);
      let visibleLessons = 0;
      group.querySelectorAll('.course-lessons > ul > li').forEach(item => {
        const lessonTitle = item.querySelector('.lt-title').textContent.toLowerCase();
        const matches = !query || courseMatches || lessonTitle.includes(query);
        item.hidden = !matches;
        if(matches) visibleLessons++;
      });
      group.hidden = Boolean(query) && !courseMatches && visibleLessons === 0;
      const collapsed = query
        ? this.searchCollapsedCourses.has(key)
        : this.collapsedCourses.has(key);
      group.classList.toggle('collapsed', collapsed);
      const lessons = group.querySelector('.course-lessons');
      const toggle = group.querySelector('.course-toggle');
      if(lessons){
        lessons.setAttribute('aria-hidden', String(collapsed));
        lessons.inert = collapsed;
      }
      if(toggle){
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${courseTitle}`);
        toggle.title = `${collapsed ? 'Expand' : 'Collapse'} ${courseTitle}`;
      }
      if(!group.hidden) visibleCourses++;
    });
    this.dom.courseSearchEmpty.hidden = !query || visibleCourses > 0;
  },
  updateCourseSummary(node, course, stats){
    const results = course.lessons
      .map(lesson => stats[lesson.id])
      .filter(result => {
        if(!result || typeof result !== 'object' || Array.isArray(result)) return false;
        const attempts = finiteStat(result.attempts) || 0;
        const wpm = finiteStat(result.bestWpm);
        const accuracy = finiteStat(result.bestAccuracy);
        const lastAt = finiteStat(result.lastAt);
        return attempts > 0 || (wpm !== null && wpm > 0) ||
          (accuracy !== null && accuracy >= 0 && accuracy <= 100) ||
          (lastAt !== null && lastAt > 0);
      });
    const average = key => {
      const values = results.map(result => ({
        value:finiteStat(result[key]),
        attempts:finiteStat(result.attempts) || 0
      })).filter(({ value, attempts }) =>
        value !== null && (key !== 'bestAccuracy' || (value >= 0 && value <= 100)) &&
        (key !== 'bestWpm' || value > 0 || attempts > 0)
      ).map(({ value }) => value);
      return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
    };
    const completed = results.length;
    const avgWpm = average('bestWpm');
    const avgAccuracy = average('bestAccuracy');
    const total = course.lessons.length;
    const text = node.querySelector('.course-summary-text');
    const progress = node.querySelector('.course-progress');
    const fill = node.querySelector('.course-progress-fill');
    const courseId = normalizeCourseId(course.courseId) || courseKey(course.title);
    const idButton = text.querySelector('.course-id-copy');
    idButton.textContent = `${courseId}`;
    idButton.dataset.courseTitle = course.title;
    idButton.setAttribute('aria-label', `Copy course ID ${courseId}`);
    text.querySelector('.course-summary-stats').textContent =
      `${completed}/${total} complete · Avg ${avgWpm === null ? '—' : `${avgWpm} WPM`} · ${avgAccuracy === null ? '—' : `${avgAccuracy}% acc`}`;
    progress.setAttribute('aria-valuenow', String(completed));
    progress.setAttribute('aria-label', `${course.title}: ${completed} of ${total} lessons completed`);
    fill.style.width = `${total ? completed / total * 100 : 0}%`;
    node.title = `${course.title}: ${completed} of ${total} lessons completed. Average per-lesson best: ${avgWpm === null ? 'no speed yet' : `${avgWpm} WPM`}, ${avgAccuracy === null ? 'no accuracy yet' : `${avgAccuracy}% accuracy`}.`;
  },
  updateGlobalLessonProgress(){
    if(!this.dom.globalLessonProgressTrack) return;
    const lessons = this.getAllCourses().flatMap(course => course.lessons);
    const stats = Storage.loadStats();
    const withResults = lessons.reduce((count, lesson) =>
      count + (hasSavedLessonActivity(lessonStatsFor(stats, lesson.id, this.lessonIdAliases)) ? 1 : 0), 0);
    const total = lessons.length;
    const max = total || 1;
    const percent = total ? Math.round(withResults / total * 100) : 0;
    const value = total ? `${withResults} of ${total}` : 'No lessons available';
    const description = total
      ? `Lessons with saved results: ${withResults} of ${total} available lessons`
      : 'No lessons are currently available';
    this.dom.globalLessonProgressValue.textContent = value;
    this.dom.globalLessonProgressTrack.setAttribute('aria-valuemax', String(max));
    this.dom.globalLessonProgressTrack.setAttribute('aria-valuenow', String(withResults));
    this.dom.globalLessonProgressTrack.setAttribute('aria-valuetext', description);
    this.dom.globalLessonProgressTrack.title = description;
    this.dom.globalLessonProgressFill.style.width = `${percent}%`;
  },
  updateLessonStats(){
    const lesson = this.currentLesson;
    if(!lesson) return;
    const result = lessonStatsFor(Storage.loadStats(), lesson.id, this.lessonIdAliases);
    const hasResults = hasSavedLessonActivity(result);
    const bestWpm = isRecord(result) ? finiteStat(result.bestWpm ?? result.wpm) : null;
    const accuracy = isRecord(result) ? finiteStat(result.bestAccuracy ?? result.accuracy) : null;
    const attempts = isRecord(result) ? finiteStat(result.attempts) : null;
    this.dom.lessonBestWpm.textContent = bestWpm === null ? '—' : String(Math.round(bestWpm));
    this.dom.lessonBestAccuracy.textContent =
      accuracy === null || accuracy < 0 || accuracy > 100 ? '—' : `${Math.round(accuracy)}%`;
    this.dom.lessonCompletedRuns.textContent =
      attempts === null || attempts <= 0 ? '—' : Math.round(attempts).toLocaleString();
    this.dom.lessonStatsEmpty.hidden = hasResults;
  },
  updateCourseSummaries(){
    const stats = Storage.loadStats();
    const courses = new Map(this.getAllCourses().map(course => [courseKey(course.title), course]));
    this.dom.courseList.querySelectorAll('.course-summary').forEach(node => {
      const course = courses.get(courseKey(node.dataset.courseSummary));
      if(course) this.updateCourseSummary(node, course, stats);
    });
  },
  renderSidebarBest(id){
    // Mirrors the ★ span renderSidebar() builds, without rebuilding the list.
    // Updating in place keeps the drawer's scroll and focus exactly where they
    // were when the lesson finished.
    const stats = Storage.loadStats();
    const best = lessonStatsFor(stats, id, this.lessonIdAliases);
    const bestWpm = isRecord(best) ? finiteStat(best.bestWpm ?? best.wpm) : null;
    const rows = Array.from(this.dom.courseList.querySelectorAll('.lesson-item'))
      .filter(row => row.dataset.id === id);
    rows.forEach(row => {
      let meta = Array.from(row.children).find(el => el.classList && el.classList.contains('lesson-meta'));
      if(bestWpm !== null && bestWpm > 0){
        if(!meta){
          meta = document.createElement('span');
          meta.className = 'lesson-meta';
          row.appendChild(meta);
        }
        meta.textContent = `★ ${bestWpm}`;
      } else if(meta){
        meta.remove();
      }
    });
    this.updateCourseSummaries();
  },
  saveOrderedLessons(courseTitle, lessons){
    lessons.forEach((lesson, index) => {
      const order = (index + 1) * 10;
      const entry = this.findLessonEntry(lesson.id);
      if(!entry) return;
      if(entry.kind === 'custom'){
        const target = this.customLessons.slice().reverse().find(item => item.id === lesson.id);
        if(target){ target.order = order; this.trackSessionLessonChange(lesson.id); }
      }else{
        const current = this.overrides[lesson.id];
        const override = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {};
        override.order = order;
        this.overrides[lesson.id] = override;
        this.trackSessionLessonChange(lesson.id);
      }
    });
    Storage.saveLessons(this.customLessons);
    Storage.saveOverrides(this.overrides);
    this.renderSidebar();
  },
  saveOrderedCourses(courseTitles){
    this.courseSequence = courseTitles.map(courseKey).filter(Boolean);
    this.savePref('courseSequence', this.courseSequence);
    this.renderSidebar();
  },
  handleSidebarDrop(e){
    e.preventDefault();
    const drag = this._drag;
    this._drag = null;
    this.dom.courseList.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    if(!drag) return;
    const lessonTarget = e.target.closest('.lesson-item');
    if(drag.type === 'lesson' && lessonTarget){
      const source = this.getAllCourses().find(course => course.lessons.some(lesson => lesson.id === drag.id));
      const target = this.getAllCourses().find(course => course.lessons.some(lesson => lesson.id === lessonTarget.dataset.id));
      if(!source || !target || source.title.toLowerCase() !== target.title.toLowerCase()) return;
      const lessons = source.lessons.filter(lesson => lesson.id !== drag.id);
      const targetIndex = lessons.findIndex(lesson => lesson.id === lessonTarget.dataset.id);
      lessons.splice(targetIndex < 0 ? lessons.length : targetIndex, 0, source.lessons.find(lesson => lesson.id === drag.id));
      this.saveOrderedLessons(source.title, lessons);
      return;
    }
    if(drag.type === 'course'){
      const target = e.target.closest('.course-group');
      if(!target) return;
      const titles = Array.from(this.dom.courseList.querySelectorAll('.course-group')).map(group => group.dataset.courseDrag);
      const from = titles.indexOf(drag.title);
      const to = titles.indexOf(target.dataset.courseDrag);
      if(from < 0 || to < 0 || from === to) return;
      titles.splice(from, 1);
      titles.splice(to, 0, drag.title);
      this.saveOrderedCourses(titles);
    }
  },
  renderSidebarActive(){
    // Switching lessons only changes which row is highlighted. Rebuilding the
    // whole drawer here reset its scroll position and made any duplicate rows
    // visible all over again, so move the .active class instead.
    const id = this.currentLesson ? this.currentLesson.id : null;
    this.dom.courseList.querySelectorAll('.lesson-item').forEach(row => {
      row.classList.toggle('active', row.dataset.id === id);
    });
  },
  updateExportButton(){
    const courses = this.getAllCourses();
    const lessons = courses.flatMap(course => course.lessons);
    const lessonIds = new Set(lessons.map(l => l.id));
    const selected = Array.from(lessonIds).filter(id => this.exportSelection.has(id)).length;
    const formatLabel = this.lessonExportFormat === 'json' ? 'JSON' : 'Markdown';
    const selectedCount = this.dom.exportLessonsBtn.querySelector('.course-action-count');
    if(selectedCount) selectedCount.textContent = selected ? String(selected) : '';
    this.dom.exportLessonsBtn.setAttribute('aria-label', selected
      ? `Export ${selected} selected lessons as ${formatLabel}`
      : `Export selected lessons as ${formatLabel}`);
    this.dom.exportLessonsBtn.title = selected
      ? `Download ${selected} selected lessons in ${formatLabel} format`
      : 'Select lessons before exporting';
    const selectAllLabel = this.dom.selectAllLessonsBtn.querySelector('.course-action-label');
    const allSelected = selected === lessonIds.size && selected > 0;
    if(selectAllLabel) selectAllLabel.textContent = allSelected ? 'Unselect all' : 'Select all';
    this.dom.selectAllLessonsBtn.setAttribute('aria-pressed', allSelected ? 'true' : selected ? 'mixed' : 'false');
    this.dom.exportAllLessonsBtn.querySelector('.course-action-count').textContent = lessonIds.size ? String(lessonIds.size) : '';
    this.dom.exportAllLessonsBtn.setAttribute('aria-label', `Export all ${lessonIds.size} lessons as ${formatLabel}`);
    this.dom.exportAllLessonsBtn.title = `Download all ${lessonIds.size} lessons in ${formatLabel} format`;
    this.dom.exportFreshCoursesBtn.querySelector('.course-action-count').textContent = courses.length ? String(courses.length) : '';
    this.dom.exportFreshCoursesBtn.setAttribute('aria-label', `Export ${courses.length} courses separately as ${formatLabel} files with fresh IDs`);
    this.dom.exportFreshCoursesBtn.title = `Download each of ${courses.length} courses as a separate ${formatLabel} file with new course and lesson IDs`;
    this.dom.exportFreshCoursesBtn.disabled = courses.length === 0;
    const changed = Array.from(lessonIds).filter(id => this.sessionLessonChanges.has(id)).length;
    const sessionJsonCount = this.dom.exportSessionLessonsBtn.querySelector('.course-action-count');
    if(sessionJsonCount) sessionJsonCount.textContent = changed ? String(changed) : '';
    this.dom.exportSessionLessonsBtn.setAttribute('aria-label', changed
      ? `Export ${changed} session-edited lessons as ${formatLabel}`
      : `Export session-edited lessons as ${formatLabel}`);
    this.dom.exportSessionLessonsBtn.title = changed
      ? `Download ${changed} session-edited lesson${changed === 1 ? '' : 's'} in ${formatLabel} format`
      : 'No session-edited lessons to export';
  },
  setLessonExportFormat(format){
    this.lessonExportFormat = format === 'markdown' ? 'markdown' : 'json';
    const isJson = this.lessonExportFormat === 'json';
    this.dom.lessonExportJsonBtn.classList.toggle('is-active', isJson);
    this.dom.lessonExportJsonBtn.setAttribute('aria-pressed', String(isJson));
    this.dom.lessonExportMarkdownBtn.classList.toggle('is-active', !isJson);
    this.dom.lessonExportMarkdownBtn.setAttribute('aria-pressed', String(!isJson));
    this.updateExportButton();
  },
  toggleAllLessonSelection(){
    const ids = Array.from(new Set(this.getAllCourses().flatMap(course => course.lessons).map(l => l.id)));
    const allSelected = ids.length > 0 && ids.every(id => this.exportSelection.has(id));
    ids.forEach(id => {
      if(allSelected) this.exportSelection.delete(id);
      else this.exportSelection.add(id);
    });
    this.renderSidebar();
  },
  toggleCourseSelection(title){
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(title));
    if(!course) return;
    const allSelected = course.lessons.every(lesson => this.exportSelection.has(lesson.id));
    course.lessons.forEach(lesson => {
      if(allSelected) this.exportSelection.delete(lesson.id);
      else this.exportSelection.add(lesson.id);
    });
    this.renderSidebar();
  },

  /* ----- lesson lifecycle ----- */
  loadLesson(lesson, courseTitle, opts = {}){
    if(this.editing) this.endInlineEdit(true); // switching lessons keeps what you edited
    this.clearPendingDeletions();
    const nextCourseTitle = courseTitle || lesson.course || '';
    const openedCourse = this.collapsedCourses.delete(courseKey(nextCourseTitle));
    if(openedCourse) this.savePref('collapsedCourses', Array.from(this.collapsedCourses));
    this.currentLesson = lesson;
    this.readingTimeMs = 0;
    this.readingStartedAt = null;
    this.lessonIntro = !this.sessionLessonVisits.has(lesson.id);
    if(this.lessonIntro){
      this.sessionLessonVisits.add(lesson.id);
      try{ sessionStorage.setItem(SESSION_VISITS_KEY, JSON.stringify([...this.sessionLessonVisits])); }catch(e){ /* continue without session persistence */ }
    }
    this.commandMode = false;
    this.clearCommandBuffer();
    this.templateUndo = [];
    this.templateRedo = [];
    this.currentCourseTitle = nextCourseTitle;
    this.updateLessonStats();
    this.lessonSource = normalizeLessonText(lesson.text);
    this.lessonMarkdown = parseLessonMarkdown(this.lessonSource, lesson);
    this.engine = new TypingEngine({ ...lesson, text:this.lessonMarkdown.text });
    this.lessonMilestones = this.resolveLessonMilestones(lesson, this.lessonMarkdown, this.engine.text.length);
    this.activeMilestone = -1;
    this.lessonTypedPositions = new Set();
    this.lessonMilestoneProgress = this.lessonMilestones.map(() => 0);
    this.renderLessonMilestones();
    this.engine.addEventListener('start', () => this.onStart());
    this.engine.addEventListener('keystroke', (e) => this.onKeystroke(e));
    this.engine.addEventListener('backspace', (e) => this.onBackspace(e));
    this.engine.addEventListener('error', (e) => this.onError(e));
    this.engine.addEventListener('wordComplete', (e) => this.onWordComplete(e));
    this.engine.addEventListener('checkpoint', (e) => this.onCheckpoint(e));
    this.engine.addEventListener('complete', (e) => this.onComplete(e));

    const saved = this.positions[lesson.id];
    const savedPosition = saved && saved.text === this.engine.text
      ? clamp(Number(saved.position) || 0, 0, this.engine.text.length)
      : 0;
    this.lessonTypedPositions = this.lessonMilestones.length && saved && saved.text === this.engine.text
      ? restoreLessonTypedPositions(saved.typedRanges, this.engine.text.length, savedPosition)
      : new Set();
    this.lessonMilestoneProgress = lessonMilestoneProgressCounts(
      this.lessonMilestones,
      this.lessonTypedPositions,
      this.engine.text.length
    );
    this.engine.pos = savedPosition;
    this.engine.wordsCompleted = (this.engine.text.slice(0, savedPosition).match(/ /g) || []).length;
    this.textView.build(this.engine.text, false, this.lessonMarkdown.formats);
    for(let i = 0; i < savedPosition; i++) this.textView.setCharState(i, 'correct');
    this.textView.moveCaret(savedPosition);
    this.keyboardView.clearNext();
    this.keyboardView.highlightNext(this.engine.text[0]);
    this.statsView.reset();
    this.state = 'idle';
    this.updateTypingPosition();
    this.updateOverlay();
    this.hideCompletion();
    this.dom.lessonTitle.textContent = lesson.title;
    this.dom.courseTag.textContent = this.currentCourseTitle;
    this.dom.lessonGoal.textContent = `Goal: ${lesson.targetWPM} wpm · ${lesson.targetAccuracy}% accuracy`;
    this.dom.captureInput.value = this.engine.text.slice(0, savedPosition);
    this.shadowValue = this.dom.captureInput.value;
    this.pauseReason = null;
    this.resetRunState();
    this.applyAnnotations();
    this.hintNext();
    this.updateProgress();
    this.stopTicker();
    this.savePref('lastLessonId', lesson.id);
    this.syncCourseCollapse(this.currentCourseTitle);
    this.renderSidebarActive();
    this.updateLessonNavigation();
    this.updateFragmentSummary();
    this.bus.dispatchEvent(new CustomEvent('lessonLoaded', { detail:{ lessonId:lesson.id } }));
    if(!this.lessonIntro && (opts.ready || savedPosition > 0)) this.beginReady(); // resume unfinished lessons without requiring the first key to wake the app
  },
  updateLessonNavigation(){
    const lessons = this.getAllCourses().flatMap(course =>
      course.lessons.map(lesson => ({ lesson, courseTitle:course.title }))
    );
    const index = lessons.findIndex(item => item.lesson.id === this.currentLesson?.id);
    const canNavigate = index >= 0 && lessons.length > 1;
    this.dom.lessonNavPosition.textContent = index >= 0 ? `${index + 1} / ${lessons.length}` : '— / —';
    this.dom.previousLessonBtn.disabled = !canNavigate;
    this.dom.nextLessonNavBtn.disabled = !canNavigate;
    if(canNavigate){
      const previous = lessons[(index - 1 + lessons.length) % lessons.length].lesson.title;
      const next = lessons[(index + 1) % lessons.length].lesson.title;
      this.dom.previousLessonBtn.title = `Previous lesson: ${previous}`;
      this.dom.previousLessonBtn.setAttribute('aria-label', `Previous lesson: ${previous}`);
      this.dom.nextLessonNavBtn.title = `Next lesson: ${next}`;
      this.dom.nextLessonNavBtn.setAttribute('aria-label', `Next lesson: ${next}`);
    }else{
      this.dom.previousLessonBtn.title = 'Previous lesson';
      this.dom.previousLessonBtn.setAttribute('aria-label', 'Previous lesson');
      this.dom.nextLessonNavBtn.title = 'Next lesson';
      this.dom.nextLessonNavBtn.setAttribute('aria-label', 'Next lesson');
    }
  },
  navigateLesson(direction){
    const lessons = this.getAllCourses().flatMap(course =>
      course.lessons.map(lesson => ({ lesson, courseTitle:course.title }))
    );
    if(!lessons.length) return;
    const index = lessons.findIndex(item => item.lesson.id === this.currentLesson?.id);
    const targetIndex = index < 0
      ? 0
      : (index + direction + lessons.length) % lessons.length;
    const target = lessons[targetIndex];
    this.loadLesson(target.lesson, target.courseTitle, { ready:true });
  },
  resolveLessonMilestones(lesson, parsed, textLength){
    if(!Array.isArray(lesson.milestones) || !parsed || !Array.isArray(parsed.sourceIndices)) return [];
    const milestones = lesson.milestones.map(milestone => {
      const sourcePosition = Number(milestone && milestone.position);
      if(!Number.isFinite(sourcePosition)) return null;
      const position = parsed.sourceIndices.findIndex(index => index >= sourcePosition);
      if(position < 0 || position >= textLength) return null;
      const title = String(milestone.title || '').trim();
      return title ? { title, position } : null;
    }).filter(Boolean).sort((a, b) => a.position - b.position);
    const unique = milestones.filter((milestone, index) => index === 0 || milestone.position > milestones[index - 1].position);
    if(unique.length < 2) return [];
    unique[0].position = 0;
    return unique;
  },
  renderLessonMilestones(){
    const milestones = this.lessonMilestones;
    const visible = milestones.length > 1;
    this.dom.lessonMilestones.hidden = !visible;
    this.dom.lessonMilestoneSteps.replaceChildren();
    if(!visible){
      this.activeMilestone = -1;
      return;
    }
    milestones.forEach((milestone, index) => {
      const step = document.createElement('button');
      step.type = 'button';
      step.className = 'lesson-milestone-step';
      step.setAttribute('aria-label', `Checkpoint ${index + 1} of ${milestones.length}: ${milestone.title}`);
      step.title = `${index + 1}. ${milestone.title}`;
      step.addEventListener('click', () => this.navigateMilestone(index));
      const fill = document.createElement('span');
      fill.className = 'lesson-milestone-step-fill';
      step.appendChild(fill);
      this.dom.lessonMilestoneSteps.appendChild(step);
    });
    this.updateMilestoneProgress(false);
  },
  updateMilestoneProgress(animate = true){
    const milestones = this.lessonMilestones;
    if(!milestones.length || !this.engine) return;
    const position = this.engine.pos;
    const foundIndex = milestones.findIndex((milestone, milestoneIndex) => {
      const end = milestones[milestoneIndex + 1]?.position ?? this.engine.text.length;
      return position < end;
    });
    const index = foundIndex < 0 ? milestones.length - 1 : foundIndex;
    const previousIndex = this.activeMilestone;
    this.activeMilestone = index;
    const milestone = milestones[index];
    if(previousIndex !== index){
      this.dom.lessonMilestoneCount.textContent = `Checkpoint ${index + 1} / ${milestones.length}`;
      this.dom.lessonMilestoneTitle.textContent = milestone.title;
      this.dom.lessonMilestoneTitle.title = milestone.title;
      if(animate && previousIndex >= 0){
        const current = this.dom.lessonMilestoneCurrent;
        current.classList.remove('is-advancing', 'is-retreating');
        void current.offsetWidth;
        current.classList.add(index > previousIndex ? 'is-advancing' : 'is-retreating');
      }
    }
    this.dom.previousMilestoneBtn.disabled = index === 0;
    this.dom.nextMilestoneBtn.disabled = index === milestones.length - 1;
    const steps = this.dom.lessonMilestoneSteps.querySelectorAll('.lesson-milestone-step');
    steps.forEach((step, stepIndex) => {
      const start = milestones[stepIndex].position;
      const end = milestones[stepIndex + 1]?.position ?? this.engine.text.length;
      const progress = clamp((this.lessonMilestoneProgress[stepIndex] || 0) / Math.max(1, end - start), 0, 1);
      const percent = Math.round(progress * 100);
      step.querySelector('.lesson-milestone-step-fill').style.width = `${percent}%`;
      step.setAttribute('aria-label', `Checkpoint ${stepIndex + 1} of ${milestones.length}: ${milestones[stepIndex].title}, ${percent}% typed. Activate to jump.`);
      step.title = `${stepIndex + 1}. ${milestones[stepIndex].title} · ${percent}% typed`;
      if(stepIndex === index) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
  },
  updateTypedMilestonePosition(position, isTyped){
    if(!this.lessonMilestones.length) return;
    setLessonTypedPosition(
      this.lessonMilestones,
      this.lessonTypedPositions,
      this.lessonMilestoneProgress,
      position,
      isTyped,
      this.engine.text.length
    );
  },
  navigateMilestone(index){
    if(!this.engine || this.editing || !this.lessonMilestones.length) return;
    const target = clamp(Math.floor(index), 0, this.lessonMilestones.length - 1);
    this.moveCaretTo(this.lessonMilestones[target].position);
  },
  stepMilestone(direction){
    if(this.activeMilestone < 0) return;
    this.navigateMilestone(this.activeMilestone + direction);
  },

  restart(){
    if(!this.engine) return;
    if(this.editing) this.endInlineEdit(true);
    this.readingTimeMs = 0;
    this.readingStartedAt = null;
    this.clearPendingDeletions();
    this.commandMode = false;
    this.clearCommandBuffer();
    this.templateUndo = [];
    this.templateRedo = [];
    this.engine.reset();
    this.dom.lessonProgressPct.textContent = '0%';
    this.lessonTypedPositions = new Set();
    this.lessonMilestoneProgress = this.lessonMilestones.map(() => 0);
    delete this.positions[this.currentLesson.id];
    Storage.savePositions(this.positions);
    this.textView.build(this.engine.text, false, this.lessonMarkdown.formats);
    this.keyboardView.clearNext();
    this.statsView.reset();
    this.updateTypingPosition();
    this.state = 'idle';
    this.pauseReason = null;
    this.resetRunState();
    this.applyAnnotations(); // masks made last run are active now
    this.hintNext();
    this.hideCompletion();
    this.activeMilestone = -1;
    this.updateMilestoneProgress(false);
    this.dom.captureInput.value = '';
    this.shadowValue = '';
    this.stopTicker();
    this.beginReady(); // a retry skips the veil: you've already seen the text
  },

  /* ----- engine event handlers ----- */
  onStart(){
    this.runStartedAt = new Date().toISOString();
    this.runStartedPerf = performance.now();
    this.runCheckpoints = [];
    this.runPauses = [];
    this.activeRunPause = null;
    this.state = 'running';
    this.pauseReason = null;
    this.lastKeyAt = performance.now();
    this.updateOverlay();
    this.updateStats();
    this.startTicker();
    this.syncMediaDeck(true);
  },
  onKeystroke(e){
    const { index, correct, quality, expected, char } = e.detail;
    this.updateTypedMilestonePosition(index, true);
    this.recordBadgeKeystroke(char, correct, expected, quality);
    this.lastKeyAt = performance.now();
    this.textView.setCharState(index, correct ? 'correct' : quality > 0 ? 'partial' : 'incorrect');
    this.textView.moveCaret(this.engine.pos);
    this.updateTypingPosition();
    this.textView.strike(index, correct, char, quality);
    this.textView.refreshWord(index);
    this.keyboardView.flashPressed(char, correct, quality);
    this.sound.playKey({ error:!correct, space: char === ' ' });
    this.flashSoundKey();
    if(!correct && this.maskSet.has(index)){
      // Typing from memory: a slip is remembered (it counts against that passage's recall score),
      // and a second miss on the same letter lets a faint hint show through the tape.
      this.maskSlips.add(index);
      const n = (this.maskMiss.get(index) || 0) + 1;
      this.maskMiss.set(index, n);
      if(n >= 2 && !this.hinted.has(index)){ this.hinted.add(index); this.refreshOverlays(); }
    }
    this.hintNext();
    this.updateProgress();
    this.recordBadgeFragment(index);
    if(this.captures.mark || this.captures.mask) this.refreshOverlays();
    this.bus.dispatchEvent(new CustomEvent('keystroke', { detail:e.detail }));
  },
  onBackspace(e){
    const { index } = e.detail;
    this.updateTypedMilestonePosition(index, false);
    this.lastKeyAt = performance.now();
    this.textView.cancelStrike(index);
    this.textView.setCharState(index, null);
    this.textView.moveCaret(this.engine.pos);
    this.updateTypingPosition();
    this.textView.refreshWord(index);
    this.sound.playKey({});
    this.flashSoundKey();
    this.hintNext();
    this.updateProgress();
    if(this.captures.mark || this.captures.mask) this.refreshOverlays();
  },
  skipWord(){
    if(!this.engine || (this.state !== 'ready' && this.state !== 'running' && !(this.commandMode && this.state === 'paused')) || this.editing) return;
    const moved = this.engine.skipToNextWord();
    if(!moved) return;
    this.dom.captureInput.value = this.engine.text.slice(0, this.engine.pos);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(this.engine.pos);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
  },
  moveCaretTo(position){
    const target = clamp(position, 0, this.engine.text.length);
    this.engine.pos = target;
    this.dom.captureInput.value = this.engine.text.slice(0, target);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(target);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
  },
  countWordsInRange(start, end){
    let words = 0, previousWord = -1;
    for(let i = start; i < end; i++){
      const word = this.textView.wordIndexForChar[i];
      if(word >= 0 && word !== previousWord){ words++; previousWord = word; }
    }
    return words;
  },
  countPendingDeletionWords(){
    return this.pendingDeletions.reduce((total, range) => total + this.countWordsInRange(range.start, range.end), 0);
  },
  remapPendingDeletions(before, after){
    this.deletionSelection = null;
    if(!this.pendingDeletions.length || before === after) return;
    const prefix = commonPrefix(before, after);
    const sharedLength = Math.min(before.length, after.length);
    const suffix = Math.min(commonSuffix(before, after), sharedLength - prefix);
    const oldChangedEnd = before.length - suffix;
    const delta = after.length - before.length;
    const remapped = [];
    this.pendingDeletions.forEach(range => {
      if(range.start < prefix){
        const end = Math.min(range.end, prefix);
        if(range.start < end) remapped.push({ start:range.start, end });
      }
      if(range.end > oldChangedEnd){
        const start = Math.max(range.start, oldChangedEnd) + delta;
        const end = range.end + delta;
        if(start < end) remapped.push({ start, end });
      }
    });
    this.pendingDeletions = [];
    remapped.sort((a, b) => a.start - b.start).forEach(range => {
      const previous = this.pendingDeletions[this.pendingDeletions.length - 1];
      if(previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
      else this.pendingDeletions.push(range);
    });
  },
  renderPendingDeletions(){
    if(this.textView && this.pendingDeletions.length) this.textView.setDeletePreviews(this.pendingDeletions);
  },
  addPendingDeletion(start, end){
    if(start >= end) return;
    const ranges = [...this.pendingDeletions, { start, end }]
      .sort((a, b) => a.start - b.start);
    this.pendingDeletions = [];
    ranges.forEach(range => {
      const previous = this.pendingDeletions[this.pendingDeletions.length - 1];
      if(previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
      else this.pendingDeletions.push({ ...range });
    });
    this.textView.setDeletePreviews(this.pendingDeletions);
  },
  stageWordDeletion(direction){
    if(!this.engine || (this.state !== 'ready' && this.state !== 'running' && !(this.commandMode && this.state === 'paused')) || this.editing) return;
    const text = this.engine.text;
    const current = this.engine.pos;
    if(!this.deletionSelection || this.deletionSelection.endpoint !== current){
      this.deletionSelection = {
        anchor:current,
        endpoint:current,
        baseRanges:this.pendingDeletions.map(range => ({ ...range }))
      };
    }
    let target = current;
    if(direction === 'forward'){
      while(target < text.length && /\s/.test(text[target])) target++;
      while(target < text.length && !/\s/.test(text[target])) target++;
      while(target < text.length && /\s/.test(text[target])) target++;
    } else {
      while(target > 0 && /\s/.test(text[target - 1])) target--;
      while(target > 0 && !/\s/.test(text[target - 1])) target--;
    }
    if(target === current) return;
    const selection = this.deletionSelection;
    selection.endpoint = target;
    this.pendingDeletions = selection.baseRanges.map(range => ({ ...range }));
    const start = Math.min(selection.anchor, target);
    const end = Math.max(selection.anchor, target);
    if(start < end) this.addPendingDeletion(start, end);
    else if(this.pendingDeletions.length) this.textView.setDeletePreviews(this.pendingDeletions);
    else this.textView.clearDeletePreviews();
    this.moveCaretTo(target);
    this.showPendingDeletionStatus();
  },
  showPendingDeletionStatus(){
    const words = this.countPendingDeletionWords();
    if(words) this.showPill('edit', `${words} word${words === 1 ? '' : 's'} queued · D commits · q clears · Esc returns`);
  },
  clearPendingDeletions(){
    if(!this.pendingDeletions.length) return;
    this.pendingDeletions = [];
    this.deletionSelection = null;
    this.textView.clearDeletePreviews();
  },
  commitPendingDeletions(){
    if(!this.pendingDeletions.length) return;
    const ranges = this.pendingDeletions.map(range => ({ ...range }));
    const words = this.countPendingDeletionWords();
    const text = this.engine.text;
    const snapshot = this.textView.snapshot(text.length);
    const originalPosition = this.engine.pos;
    const removedAt = (index) => ranges.some(range => index >= range.start && index < range.end);
    const adjustedIndex = (index) => {
      let removed = 0;
      ranges.forEach(range => {
        if(range.end <= index) removed += range.end - range.start;
      });
      return index - removed;
    };
    const states = [];
    let position = originalPosition;
    for(let i = 0; i < text.length; i++){
      if(removedAt(i)){
        if(i < originalPosition) position--;
        continue;
      }
      states[adjustedIndex(i)] = snapshot.states[i];
    }
    const badges = snapshot.badges
      .filter(badge => !removedAt(badge.charIndex))
      .map(badge => ({ ...badge, charIndex:adjustedIndex(badge.charIndex) }));
    let newText = text;
    [...ranges].reverse().forEach(range => {
      newText = newText.slice(0, range.start) + newText.slice(range.end);
    });
    newText = normalizeLessonText(newText);
    if(!newText){
      this.showPill('edit', 'Cannot delete the entire lesson', 1600);
      return;
    }
    this.clearPendingDeletions();
    this.recordTemplateUndo(text, originalPosition, { pendingDeletions:ranges });
    ranges.slice().reverse().forEach(range => this.adjustCapturesForDeletion(range.start, range.end));
    this.persistEdit(newText);
    const nextPosition = clamp(position, 0, newText.length);
    this.engine.replaceText(newText, nextPosition);
    this.textView.build(newText, true, this.lessonMarkdown.formats);
    this.textView.restore({ states, badges }, newText.length);
    this.renderPendingDeletions();
    this.dom.captureInput.value = newText.slice(0, nextPosition);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(nextPosition);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
    this.refreshOverlays();
    this.bus.dispatchEvent(new CustomEvent('lessonEdited', { detail:{ lessonId:this.currentLesson.id } }));
    this.showPill('edit', `${words} word${words === 1 ? '' : 's'} deleted`, 1200);
  },
  previousWord(){
    if(!this.engine || (this.state !== 'ready' && this.state !== 'running' && !(this.commandMode && this.state === 'paused')) || this.editing) return;
    let target = this.engine.pos;
    while(target > 0 && /\s/.test(this.engine.text[target - 1])) target--;
    while(target > 0 && !/\s/.test(this.engine.text[target - 1])) target--;
    if(target === this.engine.pos) return;
    for(let i = target; i < this.engine.pos; i++){
      this.textView.setCharState(i, null);
      this.updateTypedMilestonePosition(i, false);
    }
    this.engine.pos = target;
    this.dom.captureInput.value = this.engine.text.slice(0, target);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(target);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
  },
  recordTemplateUndo(text, pos, options = {}){
    this.templateUndo.push({
      lessonId:this.currentLesson.id,
      text,
      sourceText:options.sourceText === undefined ? this.lessonSource : options.sourceText,
      pos,
      pendingDeletions:(options.pendingDeletions || this.pendingDeletions).map(range => ({ ...range }))
    });
    this.templateRedo = [];
    this.trimTemplateHistory(this.templateUndo);
  },
  trimTemplateHistory(history){
    while(history.length > TEMPLATE_HISTORY_LIMIT || history.reduce((total, entry) => total + entry.text.length, 0) > TEMPLATE_HISTORY_MAX_CHARS){
      history.shift();
    }
  },
  applyTemplateHistoryEntry(entry){
    const snapshot = this.textView.snapshot(this.engine.pos);
    const sourceText = entry.sourceText === undefined ? entry.text : entry.sourceText;
    const parsed = parseLessonMarkdown(sourceText, this.currentLesson);
    const pos = Math.min(entry.pos, parsed.text.length);
    this.persistEdit(parsed.text, { sourceText });
    this.engine.replaceText(parsed.text, pos);
    this.textView.build(this.engine.text, true, this.lessonMarkdown.formats);
    this.textView.restore(snapshot, Math.min(pos, snapshot.states.length));
    if(entry.pendingDeletions) this.pendingDeletions = entry.pendingDeletions.map(range => ({ ...range }));
    this.renderPendingDeletions();
    this.dom.captureInput.value = this.engine.text.slice(0, pos);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(pos);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
    this.bus.dispatchEvent(new CustomEvent('lessonEdited', { detail:{ lessonId:this.currentLesson.id } }));
  },
  undoTemplateEdit(){
    const entry = this.templateUndo.pop();
    if(!entry || entry.lessonId !== this.currentLesson.id) return;
    this.templateRedo.push({
      lessonId:this.currentLesson.id,
      text:this.engine.text,
      sourceText:this.lessonSource,
      pos:this.engine.pos,
      pendingDeletions:this.pendingDeletions.map(range => ({ ...range }))
    });
    this.trimTemplateHistory(this.templateRedo);
    this.applyTemplateHistoryEntry(entry);
  },
  redoTemplateEdit(){
    const entry = this.templateRedo.pop();
    if(!entry || entry.lessonId !== this.currentLesson.id) return;
    this.templateUndo.push({
      lessonId:this.currentLesson.id,
      text:this.engine.text,
      sourceText:this.lessonSource,
      pos:this.engine.pos,
      pendingDeletions:this.pendingDeletions.map(range => ({ ...range }))
    });
    this.trimTemplateHistory(this.templateUndo);
    this.applyTemplateHistoryEntry(entry);
  },
  clearCommandBuffer(){
    this.pendingCommand = '';
    if(this.commandTimer !== null){
      clearTimeout(this.commandTimer);
      this.commandTimer = null;
    }
  },
  queueCommandBuffer(command){
    this.clearCommandBuffer();
    this.pendingCommand = command;
    this.commandTimer = setTimeout(() => {
      this.commandTimer = null;
      if(this.pendingCommand === 'r') this.redoTemplateEdit();
      this.pendingCommand = '';
    }, 800);
  },
  enterCommandMode(fromEscapeSwitch = false){
    if(this.editing || this.commandMode || !this.engine ||
       (this.state !== 'running' && this.state !== 'ready' && this.state !== 'finished' &&
        !(fromEscapeSwitch && this.state === 'paused' && this.pauseReason === 'blur'))) return;
    this.commandMode = true;
    this.deletionSelection = null;
    this.clearCommandBuffer();
    if(this.state === 'running') this.pauseTyping('command');
    this.updateStats();
    this.updateOverlay();
    this.showPill('edit', this.pendingDeletions.length
      ? `${this.countPendingDeletionWords()} word${this.countPendingDeletionWords() === 1 ? '' : 's'} queued · D commits · q clears · Esc returns`
      : 'COMMAND mode · t for typing mode · i to edit');
    this.focusInput();
  },
  leaveCommandMode(){
    if(!this.commandMode) return;
    this.stopReadingClock();
    this.stopTicker();
    this.commandMode = false;
    this.deletionSelection = null;
    this.clearCommandBuffer();
    if(this.pendingDeletions.length){
      const words = this.countPendingDeletionWords();
      this.showPill('edit', `${words} word${words === 1 ? '' : 's'} queued · D commits · q clears`);
    } else {
      this.hidePill('edit');
    }
    if(this.state === 'paused' && this.pauseReason === 'command') this.resumeTyping();
    else {
      this.updateStats();
      this.updateOverlay();
    }
  },
  activateTyping(){
    if(this.commandMode){
      this.leaveCommandMode();
      return;
    }
    if(this.state === 'running' || this.state === 'ready'){
      this.enterCommandMode();
      return;
    }
    this.activate();
  },
  startInlineEdit(){
    // Shared by `i` and `cw`: drop Command-mode chrome, then edit the lesson at the caret.
    const wasCommandMode = this.commandMode;
    this.stopReadingClock();
    this.stopTicker();
    this.commandMode = false;
    this.clearCommandBuffer();
    this.hidePill('edit');
    this.toggleInlineEdit();
    if(this.editing && this.editStart) this.editStart.wasCommandMode = wasCommandMode;
  },
  changeCurrentWord(){
    // Vim's `cw` behaves here exactly like `dw` followed by `i`: delete the current word,
    // then start editing in its place.
    this.deleteCurrentWord();
    this.startInlineEdit();
  },
  handleCommandKeydown(e){
    if(!this.commandMode) return false;
    if(e.key === 'Escape' && !this.escapeCommands && !this.pendingDeletions.length) return false;
    e.preventDefault();
    const key = e.key;
    if(key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') return true;
    if(key !== 'N' && key !== 'B') this.deletionSelection = null;
    const navigationKey = !this.pendingCommand && (key === 'n' || key === 'b');
    if(!navigationKey){
      const wasReading = this.readingStartedAt !== null;
      this.stopReadingClock();
      this.stopTicker();
      if(wasReading) this.updateStats();
    }
    if(key === 'Escape'){
      if(this.escapeCommands) this.leaveCommandMode();
      else this.clearCommandBuffer();
      return true;
    }
    if(this.pendingCommand.startsWith(':')){
      if(/^\d$/.test(key) || /^[a-z ]$/i.test(key)){
        this.pendingCommand += key;
        this.showPill('edit', /^\d+$/.test(this.pendingCommand.slice(1))
          ? `Jump to position: ${this.pendingCommand}`
          : `Command: ${this.pendingCommand}`);
      } else if(key === 'Enter'){
        const command = this.pendingCommand.slice(1).trim().toLowerCase();
        this.clearCommandBuffer();
        if(/^\d+$/.test(command)) this.jumpToPosition(Number(command));
        else if(command === 'mute'){
          this.setSoundEnabled(false);
          this.showPill('edit', 'Typing sounds muted', 1200);
        } else if(command === 'unmute'){
          this.setSoundEnabled(true);
          this.showPill('edit', 'Typing sounds on', 1200);
        }
        else if(command === 'radio off') this.setRadioPlaying(false);
        else if(command === 'radio on') this.setRadioPlaying(true);
        else this.showPill('edit', `Unknown command: :${command}`, 1800);
      } else if(key === 'Backspace' && this.pendingCommand.length > 1){
        this.pendingCommand = this.pendingCommand.slice(0, -1);
        this.showPill('edit', `Command: ${this.pendingCommand}`);
      } else {
        this.clearCommandBuffer();
      }
      return true;
    }
    if(key === 'D' && this.pendingDeletions.length){
      this.commitPendingDeletions();
      return true;
    }
    if(key === 'q' && this.pendingDeletions.length){
      this.clearPendingDeletions();
      this.clearCommandBuffer();
      this.showPill('edit', 'Queued deletions cleared', 1200);
      return true;
    }
    if(this.pendingCommand === 'm'){
      const candidate = 'm' + key.toLowerCase();
      if(candidate === 'mw'){
        this.clearCommandBuffer();
        this.markWordAtCaret('mark');
      } else if(key === 't'){
        this.clearCommandBuffer();
        this.toggleCapture('mark');
        this.leaveCommandMode();
      } else {
        this.clearCommandBuffer();
      }
      return true;
    }
    if(this.pendingCommand === 'd' || /^d\d+$/.test(this.pendingCommand)){
      if(/^\d$/.test(key)){
        const countText = this.pendingCommand.slice(1) + key;
        this.queueCommandBuffer('d' + countText);
        this.showPill('edit', `Delete ${countText} word${Number(countText) === 1 ? '' : 's'}: type w`);
        return true;
      }
      if(key === 'Backspace'){
        if(this.pendingCommand.length > 1){
          const countText = this.pendingCommand.slice(1, -1);
          this.queueCommandBuffer(countText ? 'd' + countText : 'd');
          this.showPill('edit', countText
            ? `Delete ${countText} word${Number(countText) === 1 ? '' : 's'}: type w`
            : 'Delete current word: type w');
        } else {
          this.clearCommandBuffer();
          this.deletePreviousWord();
        }
        return true;
      }
      const count = this.pendingCommand.length > 1
        ? Math.min(Number(this.pendingCommand.slice(1)), this.engine.text.length + 1)
        : 1;
      this.clearCommandBuffer();
      if(key === 'w') this.deleteCurrentWord(count);
      return true;
    }
    if(key === 'Backspace'){
      this.deletePreviousWord();
      return true;
    }
    if(this.pendingCommand === 'c'){
      this.clearCommandBuffer();
      if(key === 'w') this.changeCurrentWord();
      return true;
    }
    const restartCommand = 'restart';
    if(this.pendingCommand){
      const candidate = this.pendingCommand + key.toLowerCase();
      if(restartCommand === candidate){
        this.clearCommandBuffer();
        this.restart();
        return true;
      }
      if(restartCommand.startsWith(candidate)){
        this.queueCommandBuffer(candidate);
        return true;
      }
      if(this.pendingCommand === 'r'){
        this.clearCommandBuffer();
        this.redoTemplateEdit();
        return true;
      } else {
        this.clearCommandBuffer();
      }
    }
    if(key === 't'){ this.leaveCommandMode(); return true; }
    if(key.toLowerCase() === 'r'){
      this.queueCommandBuffer('r');
      return true;
    }
    if(key === 'd'){ this.queueCommandBuffer('d'); return true; }
    if(key === 'c'){ this.queueCommandBuffer('c'); return true; }
    if(key === 'x'){ this.deleteCharacterAtCaret(); return true; }
    if(key === 'n' || key === 'b'){
      const previousPosition = this.engine.pos;
      if(key === 'n') this.skipWord();
      else this.previousWord();
      if(this.engine.pos !== previousPosition){
        this.startReadingClock();
        this.updateStats();
        if(this.readingStartedAt !== null) this.startTicker();
      }
      return true;
    }
    if(key === 'N'){ this.stageWordDeletion('forward'); return true; }
    if(key === 'B'){ this.stageWordDeletion('backward'); return true; }
    if(key === 'u'){ this.undoTemplateEdit(); return true; }
    if(key === 'm'){
      this.clearCommandBuffer();
      this.pendingCommand = 'm';
      this.commandTimer = setTimeout(() => {
        this.commandTimer = null;
        if(this.pendingCommand === 'm') this.toggleCapture('mark');
        this.pendingCommand = '';
      }, 800);
      return true;
    }
    if(key === ':'){
      this.clearCommandBuffer();
      this.pendingCommand = ':';
      this.showPill('edit', 'Jump to position: :');
      return true;
    }
    if(key === 'M'){ this.markWordAtCaret('mask'); return true; }
    if(key === 'i'){ this.startInlineEdit(); return true; }
    this.pendingCommand = '';
    return true;
  },
  deleteCharacterAtCaret(){
    if(!this.engine || (this.state !== 'ready' && this.state !== 'running' && !(this.commandMode && this.state === 'paused')) || this.editing) return;
    const eng = this.engine;
    const text = eng.text;
    const pos = eng.pos;
    if(pos >= text.length) return;
    const nextCharacter = text.codePointAt(pos);
    const end = pos + (nextCharacter > 0xFFFF ? 2 : 1);
    const newText = text.slice(0, pos) + text.slice(end);
    if(!newText.trim()) return;
    const snapshot = this.textView.snapshot(pos);
    this.recordTemplateUndo(text, pos);
    this.persistEdit(newText);
    this.adjustCapturesForDeletion(pos, end);
    eng.replaceText(newText, pos);
    this.textView.build(eng.text, true, this.lessonMarkdown.formats);
    this.textView.restore(snapshot, eng.pos);
    this.renderPendingDeletions();
    this.dom.captureInput.value = eng.text.slice(0, eng.pos);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(eng.pos);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
    this.refreshOverlays();
    this.bus.dispatchEvent(new CustomEvent('lessonEdited', { detail:{ lessonId:this.currentLesson.id } }));
  },
  deleteCurrentWord(count = 1){
    if(!this.engine || (this.state !== 'ready' && this.state !== 'running' && !(this.commandMode && this.state === 'paused')) || this.editing) return;
    const eng = this.engine;
    const text = eng.text;
    const pos = eng.pos;
    let start = pos;
    let end = pos;
    const wordCount = Math.min(Math.floor(count), text.length + 1);
    for(let i = 0; i < wordCount; i++){
      let wordStart = end;
      while(wordStart < text.length && /\s/.test(text[wordStart])) wordStart++;
      if(wordStart === text.length){
        let previousStart = start;
        while(previousStart > 0 && /\s/.test(text[previousStart - 1])) previousStart--;
        while(previousStart > 0 && !/\s/.test(text[previousStart - 1])) previousStart--;
        if(previousStart === start) break;
        start = previousStart;
        continue;
      }
      end = wordStart;
      while(end < text.length && !/\s/.test(text[end])) end++;
      if(end < text.length){
        while(end < text.length && /\s/.test(text[end])) end++;
      }
    }
    this.deleteTextRange(start, end, pos);
  },
  deleteTextRange(start, end, newPosition){
    if(!this.engine || start >= end) return false;
    const eng = this.engine;
    const text = eng.text;
    const newText = normalizeLessonText(text.slice(0, start) + text.slice(end));
    if(!newText || newText === text) return false;
    const snapshot = this.textView.snapshot(eng.pos);
    this.recordTemplateUndo(text, eng.pos);
    this.persistEdit(newText);
    this.adjustCapturesForDeletion(start, end);
    eng.replaceText(newText, Math.min(newPosition, newText.length));
    this.textView.build(eng.text, true, this.lessonMarkdown.formats);
    this.textView.restore(snapshot, eng.pos);
    this.renderPendingDeletions();
    this.dom.captureInput.value = eng.text.slice(0, eng.pos);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(eng.pos);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
    this.refreshOverlays();
    this.bus.dispatchEvent(new CustomEvent('lessonEdited', { detail:{ lessonId:this.currentLesson.id } }));
    return true;
  },
  deletePreviousWord(){
    if(!this.engine || (this.state !== 'ready' && this.state !== 'running' && !(this.commandMode && this.state === 'paused')) || this.editing) return;
    const text = this.engine.text;
    const pos = this.engine.pos;
    let end = pos;
    while(end > 0 && /\s/.test(text[end - 1])) end--;
    let start = end;
    while(start > 0 && !/\s/.test(text[start - 1])) start--;
    if(start === pos) return;
    this.deleteTextRange(start, pos, start);
  },
  adjustCapturesForDeletion(start, end){
    const removed = end - start;
    if(removed <= 0) return;
    ['mark', 'mask'].forEach(kind => {
      const capture = this.captures[kind];
      if(!capture) return;
      if(capture.start >= end) capture.start -= removed;
      else if(capture.start > start) capture.start = start;
    });
  },
  updateTypingPosition(){
    if(this.engine){
      this.statsView.updatePosition(this.engine.pos, this.engine.text.length);
      this.updateStats();
    }
    this.syncMediaDeck();
  },
  startReadingClock(){
    if(this.commandMode && this.engine && !this.engine.finished &&
       this.engine.startTime !== null && this.readingStartedAt === null){
      this.readingStartedAt = performance.now();
      this.syncMediaDeck();
      this.resumeMediaVideo();
    }
  },
  stopReadingClock(){
    if(this.readingStartedAt !== null){
      this.readingTimeMs += Math.max(0, performance.now() - this.readingStartedAt);
      this.readingStartedAt = null;
      this.pauseMediaVideo();
    }
  },
  getReadingTimeMs(now = performance.now()){
    return this.readingTimeMs + (this.readingStartedAt === null ? 0 : Math.max(0, now - this.readingStartedAt));
  },
  updateStats(){
    if(!this.engine || !this.statsView) return;
    const stats = this.engine.getStats();
    this.syncMediaPlaybackRate(stats);
    const readingMs = this.getReadingTimeMs();
    const engagedMs = stats.elapsedMs + readingMs;
    const hasRunPace = stats.elapsedMs >= 10000 && stats.keystrokes >= 10 && stats.wpm > 0;
    const estimateWpm = hasRunPace ? stats.wpm : this.globalAvgWpm;
    const remainingChars = Math.max(0, this.engine.text.length - this.engine.pos);
    const remainingMs = remainingChars === 0 ? 0
      : (estimateWpm > 0 ? Math.ceil((remainingChars / 5 / estimateWpm) * 60000) : null);
    this.statsView.update(stats, {
      engagedMs,
      readingMs,
      typingPercent: engagedMs > 0 ? Math.round((stats.elapsedMs / engagedMs) * 100) : null,
      readingPercent: engagedMs > 0
        ? 100 - Math.round((stats.elapsedMs / engagedMs) * 100)
        : null,
      estimateWpm,
      remainingMs
    });
  },
  jumpToPosition(position){
    if(!this.engine || !Number.isInteger(position)) return;
    const target = Math.max(0, Math.min(position, this.engine.text.length));
    const current = this.engine.pos;
    if(target < current){
      for(let i = target; i < current; i++) this.textView.setCharState(i, null);
    }
    this.engine.pos = target;
    this.dom.captureInput.value = this.engine.text.slice(0, target);
    this.shadowValue = this.dom.captureInput.value;
    this.textView.moveCaret(target);
    this.updateTypingPosition();
    this.updateProgress();
    this.saveCursorPosition();
    this.hintNext();
    this.refreshOverlays();
    this.showPill('edit', target === position ? `Position ${target}` : `Position ${position} → ${target}`, 1200);
  },
  onError(e){
    this.textView.shake();
    this.bus.dispatchEvent(new CustomEvent('error', { detail:e.detail }));
  },
  onWordComplete(e){
    this.textView.popWord(e.detail.charIndex);
    this.bus.dispatchEvent(new CustomEvent('wordComplete', { detail:e.detail }));
  },
  onCheckpoint(e){
    const { wpm, charIndex } = e.detail;
    if(this.runStartedPerf !== null){
      this.runCheckpoints.push({
        elapsedMs:Math.round(performance.now() - this.runStartedPerf),
        charIndex,
        wpm
      });
    }
    const target = this.currentLesson.targetWPM || 30;
    let label = '', good = false;
    if(wpm >= target*1.2){ label = 'Great!'; good = true; }
    else if(wpm >= target){ label = 'Nice!'; good = true; }
    this.textView.addCheckpoint({ charIndex, wpm, label, good });
    this.recordBadgePace(wpm, target);
    this.bus.dispatchEvent(new CustomEvent('checkpoint', { detail:e.detail }));
  },
  onComplete(e){
    // a span still open at the last character closes there
    if(this.captures.mark) this.commitCapture('mark');
    if(this.captures.mask) this.commitCapture('mask');
    this.state = 'finished';
    this.stopReadingClock();
    this.saveRunRecord(e.detail);
    this.recordBadgeCompletion();
    delete this.positions[this.currentLesson.id];
    Storage.savePositions(this.positions);
    this.stopTicker();
    this.keyboardView.clearNext();
    this.sound.playComplete();
    this.saveBestStats(e.detail);
    const recall = this.recordRecall();
    this.updateStrokeSignals();
    this.showCompletion(e.detail);
    if(recall) this.appendRecallLine(recall);
    // Update the completed row's ★ in place. Rebuilding the whole drawer here
    // could not add a lesson, but it did reset scroll/focus and made any
    // already-present duplicate rows look like they had just appeared.
    this.renderSidebarBest(this.currentLesson.id);
    this.syncMediaDeck();
    this.bus.dispatchEvent(new CustomEvent('lessonComplete', { detail:{ lessonId:this.currentLesson.id, stats:e.detail, recall } }));
  },

  saveRunRecord(stats){
    if(!this.currentLesson || !this.runStartedAt) return;
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(this.currentCourseTitle));
    const run = {
      runId:generatedId('run'),
      userId:this.identity.userId,
      sessionId:this.sessionIdentity.sessionId,
      startedAt:this.runStartedAt,
      completedAt:new Date().toISOString(),
      courseId:course ? course.courseId : courseKey(this.currentCourseTitle),
      courseTitle:this.currentCourseTitle,
      lessonId:this.currentLesson.id,
      lessonTitle:this.currentLesson.title,
      targetWpm:this.currentLesson.targetWPM ?? null,
      targetAccuracy:this.currentLesson.targetAccuracy ?? null,
      stats:{
        wpm:stats.wpm,
        accuracy:stats.accuracy,
        elapsedMs:stats.elapsedMs,
        readingTimeMs:this.readingTimeMs,
        keystrokes:stats.keystrokes,
        correctKeystrokes:Number.isFinite(stats.correctKeystrokes)
          ? stats.correctKeystrokes
          : Math.max(0, stats.keystrokes - stats.errors),
        weightedCorrectKeystrokes:Number.isFinite(stats.weightedCorrectKeystrokes)
          ? stats.weightedCorrectKeystrokes
          : Math.max(0, stats.keystrokes - stats.errors),
        longestCleanStreak:this.engine ? this.engine.longestCleanStreak : 0,
        errors:stats.errors,
        backspaces:stats.backspaces
      },
      checkpoints:this.runCheckpoints.slice(),
      pauses:this.runPauses.slice()
    };
    const runs = Storage.loadRunHistory();
    runs.push(run);
    Storage.saveRunHistory(runs);
    this.completedLessonRun = run;
  },

  updateBadgeShelf(newlyEarned = []){
    this.updateBadgeStreakSummary();
    this.updateAccentTrail();
    if(!this.dom.badgeList) return;
    const badges = badgeStatuses(this.achievements || Storage.loadBadges());
    const earnedCount = badges.filter(badge => badge.earned).length;
    this.dom.badgeCount.textContent = `${earnedCount} / ${badges.length} earned`;
    this.dom.badgeList.replaceChildren();
    badges.forEach(badge => {
      const item = document.createElement('li');
      item.className = 'badge-item';
      item.classList.toggle('is-earned', badge.earned);
      item.classList.toggle('is-checkpoint', badge.metric === 'targetPaceReached' || badge.metric === 'greatPaceReached');
      item.title = badge.description;

      const symbol = document.createElement('span');
      symbol.className = 'badge-symbol';
      symbol.setAttribute('aria-hidden', 'true');
      symbol.textContent = badge.metric === 'characters' ? badge.characters
        : badge.metric === 'targetPaceReached' || badge.metric === 'greatPaceReached' ? 'WPM'
          : badge.metric === 'fragmentsVisited' || badge.metric === 'fullyExploredLessons' ? '¼' : '✦';

      const detail = document.createElement('span');
      detail.className = 'badge-detail';
      const name = document.createElement('span');
      name.className = 'badge-name';
      name.textContent = badge.label;
      const progress = document.createElement('span');
      progress.className = 'badge-progress-label';
      const progressUnit = badge.metric === 'characters' ? ' characters'
        : badge.metric === 'targetPaceReached' ? ' target checkpoints'
          : badge.metric === 'greatPaceReached' ? ' great checkpoints'
            : badge.metric === 'longestCleanStreak' ? ' error-free keystrokes'
              : badge.metric === 'fragmentsVisited' ? ' fragments'
                : badge.metric === 'fullyExploredLessons' ? ' lessons'
                  : badge.metric === 'frontierFragments' ? ' first traces'
                    : badge.metric === 'firstStrokeClaims' ? ' first stroke claims' : '';
      progress.textContent = `${Math.min(badge.current, badge.target).toLocaleString()} / ${badge.target.toLocaleString()}${progressUnit}`;
      const track = document.createElement('span');
      track.className = 'badge-progress-track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', `${badge.label} progress`);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', String(badge.target));
      track.setAttribute('aria-valuenow', String(Math.min(badge.current, badge.target)));
      const fill = document.createElement('span');
      fill.className = 'badge-progress-fill';
      fill.style.width = `${Math.min(100, Math.round((badge.current / badge.target) * 100))}%`;
      track.appendChild(fill);
      detail.append(name, progress, track);
      item.append(symbol, detail);
      this.dom.badgeList.appendChild(item);
    });
    if(newlyEarned.length){
      const paceBadges = newlyEarned.filter(badge => badge.metric === 'targetPaceReached' || badge.metric === 'greatPaceReached');
      if(paceBadges.length){
        const headline = paceBadges.some(badge => badge.metric === 'greatPaceReached') ? 'Great!' : 'Nice!';
        this.announceBadgeMessage(`${headline} · WPM checkpoint badge${paceBadges.length === 1 ? '' : 's'}: ${paceBadges.map(badge => badge.label).join(', ')}.`, 'checkpoint');
      }else{
        this.announceBadgeMessage(`Badge earned: ${newlyEarned.map(badge => badge.label).join(', ')}.`);
      }
    }
  },
  updateBadgeStreakSummary(){
    const progress = this.achievements || Storage.loadBadges();
    if(this.dom.badgeCurrentStreak) this.dom.badgeCurrentStreak.textContent = progress.currentCleanStreak.toLocaleString();
    if(this.dom.badgeBestStreak) this.dom.badgeBestStreak.textContent = progress.longestCleanStreak.toLocaleString();
    if(this.dom.badgeStrokeClaimCount){
      this.dom.badgeStrokeClaimCount.textContent = `${progress.firstStrokeClaims.toLocaleString()} first-stroke claim${progress.firstStrokeClaims === 1 ? '' : 's'}`;
    }
  },
  updateAccentTrail(){
    const { badgeAccentCount, badgeAccentTrack, badgeAccentFill, badgeAccentGlyphs } = this.dom;
    if(!badgeAccentCount || !badgeAccentTrack || !badgeAccentFill || !badgeAccentGlyphs) return;
    const progress = this.achievements || Storage.loadBadges();
    const characters = Array.from(ACCENT_TRAIL_CHARACTERS);
    const collected = characters.filter(character => progress.characters[character]).length;
    badgeAccentCount.textContent = `${collected} / ${characters.length}`;
    badgeAccentTrack.setAttribute('aria-valuemax', String(Math.max(1, characters.length)));
    badgeAccentTrack.setAttribute('aria-valuenow', String(collected));
    badgeAccentTrack.setAttribute('aria-valuetext', `${collected} of ${characters.length} accented characters typed exactly`);
    badgeAccentFill.style.width = `${characters.length ? Math.round((collected / characters.length) * 100) : 0}%`;
    badgeAccentGlyphs.replaceChildren();
    characters.forEach(character => {
      const glyph = document.createElement('span');
      const earned = !!progress.characters[character];
      glyph.className = 'badge-accent-glyph';
      glyph.classList.toggle('is-collected', earned);
      glyph.setAttribute('role', 'listitem');
      glyph.textContent = character;
      glyph.title = `${character} · ${earned ? 'collected' : 'not yet typed exactly'}`;
      badgeAccentGlyphs.appendChild(glyph);
    });
  },
  getFragmentAtlas(){
    const lessonCounts = new Map();
    const lessonLengths = new Map();
    this.getAllCourses().flatMap(course => course.lessons).forEach(lesson => {
      if(!lesson || typeof lesson.id !== 'string') return;
      const count = lessonFragmentCount(lesson.text);
      if(count){
        lessonCounts.set(lesson.id, count);
        lessonLengths.set(lesson.id, String(lesson.text || '').length);
      }
    });
    const reporters = new Map(Array.from(lessonCounts, ([lessonId, count]) => [
      lessonId,
      Array.from({ length:count }, () => new Set())
    ]));
    const profiles = new Set();
    const addReport = (profileId, lessonId, fragment) => {
      const ranges = reporters.get(lessonId);
      if(!ranges || !Number.isInteger(fragment) || fragment < 0 || fragment >= ranges.length) return false;
      ranges[fragment].add(profileId);
      profiles.add(profileId);
      return true;
    };
    const addCoverage = (profileId, rawCoverage) => {
      const coverage = normalizeFragmentCoverage(rawCoverage);
      if(!coverage) return;
      Object.entries(coverage.lessons).forEach(([lessonId, report]) => {
        const count = lessonCounts.get(lessonId);
        if(count !== report.fragmentCount) return;
        for(let fragment = 0; fragment < count; fragment++){
          if(report.visitedMask & (1 << fragment)) addReport(profileId, lessonId, fragment);
        }
      });
    };
    const addCheckpoints = (profileId, runs) => {
      if(!Array.isArray(runs)) return;
      runs.slice(0, 10000).forEach(run => {
        if(!isRecord(run) || typeof run.lessonId !== 'string' || !Array.isArray(run.checkpoints)) return;
        const count = lessonCounts.get(run.lessonId);
        const length = lessonLengths.get(run.lessonId) || 0;
        if(!count || !length) return;
        run.checkpoints.slice(0, 1000).forEach(checkpoint => {
          const index = checkpoint && Number(checkpoint.charIndex);
          if(!Number.isSafeInteger(index) || index < 0 || index >= length) return;
          const fragment = clamp(Math.floor((index / length) * count), 0, count - 1);
          addReport(profileId, run.lessonId, fragment);
        });
      });
    };
    const peerMap = new Map();
    let importedPeers = [];
    try{ importedPeers = Storage.loadOtherUserStats(); }catch(e){ /* an unreadable optional archive must not block local play */ }
    [...(Array.isArray(this.staticPeerStats) ? this.staticPeerStats : []), ...importedPeers].forEach(peer => {
      if(!isRecord(peer) || typeof peer.userId !== 'string' || !peer.userId) return;
      const current = peerMap.get(peer.userId);
      peerMap.set(peer.userId, current ? mergePeerStats(current, peer) : peer);
    });
    peerMap.forEach((peer, profileId) => {
      addCoverage(profileId, peer.fragmentCoverage);
      addCheckpoints(profileId, peer.runs);
    });
    const localId = this.identity && this.identity.userId ? this.identity.userId : 'local-browser';
    addCoverage(localId, fragmentCoverageForProgress(this.achievements || Storage.loadBadges()));
    addCheckpoints(localId, Storage.loadRunHistory());
    return { lessonCounts, reporters, profiles };
  },
  getStrokeAtlas(){
    if(this.strokeAtlasCache) return this.strokeAtlasCache;
    const profiles = new Map();
    const localId = this.identity && this.identity.userId;
    const sources = [
      ...(Array.isArray(this.staticPeerStats) ? this.staticPeerStats : []),
      ...Storage.loadOtherUserStats()
    ];
    sources.forEach(profile => {
      if(!isRecord(profile) || typeof profile.userId !== 'string') return;
      const userId = profile.userId.trim();
      if(!userId || userId === localId) return;
      const current = profiles.get(userId);
      profiles.set(userId, current ? mergePeerStats(current, profile) : profile);
    });
    const reporters = new Map();
    profiles.forEach((profile, userId) => {
      const reports = normalizeStrokeReports(profile.strokeReports);
      if(!reports) return;
      Object.entries(reports.lessons).forEach(([lessonId, lesson]) => {
        if(!reporters.has(lessonId)) reporters.set(lessonId, new Map());
        const byCharacter = reporters.get(lessonId);
        Object.entries(lesson.characters).forEach(([character, report]) => {
          if(!report.attempts) return;
          if(!byCharacter.has(character)) byCharacter.set(character, new Set());
          byCharacter.get(character).add(userId);
        });
      });
    });
    this.strokeAtlasCache = { profiles:Array.from(profiles), reporters };
    return this.strokeAtlasCache;
  },
  updateStrokeSignals(){
    const { profiles } = this.getStrokeAtlas();
    const sources = [...profiles];
    const localId = this.identity && this.identity.userId;
    if(localId && this.achievements) sources.push([localId, { strokeReports:this.achievements.strokeReports }]);
    const totals = new Map();
    let reportingProfiles = 0;
    sources.forEach(([userId, profile]) => {
      const reports = normalizeStrokeReports(profile.strokeReports);
      if(!reports) return;
      let hasReport = false;
      Object.values(reports.lessons).forEach(lesson => {
        Object.entries(lesson.characters).forEach(([character, report]) => {
          if(report.attempts > 0) hasReport = true;
          if(report.misses <= 0) return;
          let total = totals.get(character);
          if(!total){
            total = { misses:0, mistakeWeight:0, users:new Set() };
            totals.set(character, total);
          }
          total.misses += report.misses;
          total.mistakeWeight += report.mistakeWeight;
          total.users.add(userId);
        });
      });
      if(hasReport) reportingProfiles++;
    });
    const { badgeStrokeProfiles, badgeStrokeList } = this.dom;
    if(!badgeStrokeProfiles || !badgeStrokeList) return;
    badgeStrokeProfiles.textContent = `${reportingProfiles.toLocaleString()} reporting profile${reportingProfiles === 1 ? '' : 's'}`;
    badgeStrokeList.replaceChildren();
    const common = Array.from(totals.entries())
      .sort((a, b) => b[1].mistakeWeight - a[1].mistakeWeight || b[1].misses - a[1].misses || a[0].localeCompare(b[0]))
      .slice(0, 5);
    if(!common.length){
      const empty = document.createElement('li');
      empty.className = 'badge-stroke-empty';
      empty.textContent = 'No imperfect-stroke reports in the available snapshots yet.';
      badgeStrokeList.appendChild(empty);
      return;
    }
    common.forEach(([character, total]) => {
      const item = document.createElement('li');
      const label = character === '\n' ? '↵ newline' : character === '\t' ? '⇥ tab' : character === ' ' ? 'space' : character;
      const weight = Math.round(total.mistakeWeight * 100) / 100;
      item.textContent = `${label} · ${weight.toLocaleString()} weighted miss points · ${total.misses.toLocaleString()} imperfect attempts · ${total.users.size.toLocaleString()} profile${total.users.size === 1 ? '' : 's'}`;
      badgeStrokeList.appendChild(item);
    });
  },
  updateFragmentSummary(atlas){
    const { badgeFragmentCount, badgeUnvisitedFragments, badgeFragmentTrack, badgeFragmentFill,
      badgePersonalFragmentCount, badgeFrontierCount } = this.dom;
    if(!badgeFragmentCount || !badgeUnvisitedFragments || !badgeFragmentTrack || !badgeFragmentFill) return;
    atlas = atlas || this.getFragmentAtlas();
    const progress = this.achievements || Storage.loadBadges();
    const { lessonCounts, reporters, profiles } = atlas;
    const total = Array.from(lessonCounts.values()).reduce((sum, count) => sum + count, 0);
    let traced = 0;
    let personallyVisited = 0;
    lessonCounts.forEach((count, lessonId) => {
      const ranges = reporters.get(lessonId) || [];
      ranges.forEach(reportersForRange => {
        if(reportersForRange.size) traced++;
      });
      if(progress.fragmentCounts[lessonId] === count){
        personallyVisited += countVisitedFragments(progress.visitedFragments[lessonId] || 0, count);
      }
    });
    const unreported = Math.max(0, total - traced);
    badgeFragmentCount.textContent = `${traced.toLocaleString()} / ${total.toLocaleString()}`;
    badgeUnvisitedFragments.textContent = total
      ? profiles.size
        ? `${unreported.toLocaleString()} range${unreported === 1 ? '' : 's'} have no trace in ${profiles.size} reporting profile${profiles.size === 1 ? '' : 's'}; gaps are unknown.`
        : 'No range reports yet; unreported does not mean untouched.'
      : 'No lesson fragments available yet';
    badgeFragmentTrack.setAttribute('aria-valuemax', String(Math.max(1, total)));
    badgeFragmentTrack.setAttribute('aria-valuenow', String(traced));
    badgeFragmentTrack.setAttribute('aria-valuetext', total
      ? `${traced} of ${total} lesson ranges have a known report; ${unreported} have no report in this incomplete archive.`
      : 'No lesson fragments are available yet.');
    badgeFragmentFill.style.width = `${total ? Math.min(100, Math.round((traced / total) * 100)) : 0}%`;
    if(badgePersonalFragmentCount) badgePersonalFragmentCount.textContent = `Your trail: ${personallyVisited.toLocaleString()} / ${total.toLocaleString()}`;
    if(badgeFrontierCount) badgeFrontierCount.textContent = `${progress.frontierFragments.toLocaleString()} first-trace claims`;
  },
  announceBadgeMessage(message, kind = 'achievement'){
    const announcement = this.dom.badgeAnnouncement;
    if(!announcement) return;
    announcement.classList.toggle('is-checkpoint', kind === 'checkpoint');
    announcement.textContent = message;
    announcement.hidden = false;
    const { textShell, textDisplay, caret } = this.dom;
    if(textShell && textDisplay && caret){
      const shellRect = textShell.getBoundingClientRect();
      const displayRect = textDisplay.getBoundingClientRect();
      const caretRect = caret.getBoundingClientRect();
      const left = clamp(caretRect.left - shellRect.left, 0, Math.max(0, textShell.clientWidth - announcement.offsetWidth));
      const below = caretRect.bottom - shellRect.top + 3;
      const displayBottom = displayRect.bottom - shellRect.top;
      const top = below + announcement.offsetHeight <= displayBottom
        ? below
        : Math.max(0, caretRect.top - shellRect.top - announcement.offsetHeight - 3);
      announcement.style.left = `${left}px`;
      announcement.style.top = `${top}px`;
    }
    if(this.badgeAnnouncementTimer !== null) clearTimeout(this.badgeAnnouncementTimer);
    this.badgeAnnouncementTimer = setTimeout(() => {
      announcement.hidden = true;
      this.badgeAnnouncementTimer = null;
    }, 5000);
  },
  recordStrokeReport(progress, expected, quality){
    if(!this.currentLesson || typeof expected !== 'string') return;
    const character = expected.normalize('NFC');
    if(Array.from(character).length !== 1) return;
    const lessonId = this.currentLesson.id;
    const reports = progress.strokeReports || (progress.strokeReports = { version:1, lessons:Object.create(null) });
    const lesson = reports.lessons[lessonId] || (reports.lessons[lessonId] = { characters:Object.create(null) });
    const firstReport = !lesson.characters[character];
    if(firstReport){
      const peerReports = this.getStrokeAtlas().reporters.get(lessonId);
      const knownReport = !!(peerReports && peerReports.has(character) && peerReports.get(character).size);
      if(!knownReport){
        const claims = progress.strokeClaims[lessonId] || (progress.strokeClaims[lessonId] = []);
        if(!claims.includes(character)) claims.push(character);
      }
    }
    const report = lesson.characters[character] || (lesson.characters[character] = {
      firstAt:new Date().toISOString(), attempts:0, misses:0, mistakeWeight:0
    });
    const grade = Number.isFinite(quality) ? clamp(quality, 0, 1) : 0;
    report.attempts = Math.min(Number.MAX_SAFE_INTEGER, report.attempts + 1);
    if(grade < 1){
      report.misses = Math.min(Number.MAX_SAFE_INTEGER, report.misses + 1);
      report.mistakeWeight = Math.min(Number.MAX_SAFE_INTEGER, report.mistakeWeight + (1 - grade));
    }
  },
  recordBadgeKeystroke(character, correct, expected, quality){
    if(typeof character !== 'string') return;
    const progress = this.achievements || Storage.loadBadges();
    const previous = new Set(badgeStatuses(progress).filter(badge => badge.earned).map(badge => badge.id));
    let newCharacter = false;
    this.recordStrokeReport(progress, expected, quality);
    if(correct){
      progress.correctCharacters = Math.min(Number.MAX_SAFE_INTEGER, progress.correctCharacters + 1);
      progress.currentCleanStreak = Math.min(Number.MAX_SAFE_INTEGER, progress.currentCleanStreak + 1);
      const typed = character.normalize('NFC');
      const tracked = BADGE_TRACKED_CHARACTERS.has(typed) || Array.from(progress.challengeCharacters).includes(typed);
      newCharacter = tracked && !progress.characters[typed];
      if(tracked) progress.characters[typed] = true;
    }else{
      progress.currentCleanStreak = 0;
    }
    progress.longestCleanStreak = Math.max(progress.longestCleanStreak, progress.currentCleanStreak);
    this.achievements = normalizeBadgeProgress(progress);
    const newlyEarned = badgeStatuses(this.achievements)
      .filter(badge => badge.earned && !previous.has(badge.id));
    Storage.saveBadges(this.achievements);
    this.updateBadgeStreakSummary();
    if(newCharacter || newlyEarned.length || this.achievements.correctCharacters % 25 === 0){
      this.updateBadgeShelf(newlyEarned);
    }
  },
  recordBadgeFragment(index){
    if(!this.currentLesson || !this.engine || !Number.isInteger(index) || this.engine.text.length === 0) return;
    const fragmentCount = lessonFragmentCount(this.engine.text);
    if(!fragmentCount) return;
    const fragment = clamp(Math.floor((index / this.engine.text.length) * fragmentCount), 0, fragmentCount - 1);
    const progress = this.achievements || Storage.loadBadges();
    const lessonId = this.currentLesson.id;
    const previousMask = progress.fragmentCounts[lessonId] === fragmentCount
      ? progress.visitedFragments[lessonId] || 0
      : 0;
    const nextMask = previousMask | (1 << fragment);
    if(nextMask === previousMask) return;
    const previous = new Set(badgeStatuses(progress).filter(badge => badge.earned).map(badge => badge.id));
    const atlas = this.getFragmentAtlas();
    const knownRangeReports = atlas.reporters.get(lessonId);
    const hasKnownTrace = !!(knownRangeReports && knownRangeReports[fragment] && knownRangeReports[fragment].size);
    progress.visitedFragments[lessonId] = nextMask;
    progress.fragmentCounts[lessonId] = fragmentCount;
    const localId = this.identity && this.identity.userId ? this.identity.userId : 'local-browser';
    if(knownRangeReports) knownRangeReports[fragment].add(localId);
    atlas.profiles.add(localId);
    if(!hasKnownTrace){
      const previousFrontierMask = progress.frontierCounts[lessonId] === fragmentCount
        ? progress.frontierClaims[lessonId] || 0
        : 0;
      progress.frontierClaims[lessonId] = previousFrontierMask | (1 << fragment);
      progress.frontierCounts[lessonId] = fragmentCount;
    }
    this.achievements = normalizeBadgeProgress(progress);
    const newlyEarned = badgeStatuses(this.achievements)
      .filter(badge => badge.earned && !previous.has(badge.id));
    Storage.saveBadges(this.achievements);
    this.updateFragmentSummary(atlas);
    this.updateBadgeShelf(newlyEarned);
  },
  recordBadgeCompletion(){
    const progress = this.achievements || Storage.loadBadges();
    const previous = new Set(badgeStatuses(progress).filter(badge => badge.earned).map(badge => badge.id));
    progress.completedRuns = Math.min(Number.MAX_SAFE_INTEGER, progress.completedRuns + 1);
    this.achievements = normalizeBadgeProgress(progress);
    const newlyEarned = badgeStatuses(this.achievements)
      .filter(badge => badge.earned && !previous.has(badge.id));
    Storage.saveBadges(this.achievements);
    this.updateBadgeShelf(newlyEarned);
  },
  recordBadgePace(wpm, target){
    const speed = Number(wpm), goal = Number(target);
    if(!Number.isFinite(speed) || !Number.isFinite(goal) || goal <= 0 || speed < goal) return;
    const progress = this.achievements || Storage.loadBadges();
    const previous = new Set(badgeStatuses(progress).filter(badge => badge.earned).map(badge => badge.id));
    progress.targetPaceReached = 1;
    if(speed >= goal * 1.2) progress.greatPaceReached = 1;
    this.achievements = normalizeBadgeProgress(progress);
    const newlyEarned = badgeStatuses(this.achievements)
      .filter(badge => badge.earned && !previous.has(badge.id));
    if(!newlyEarned.length) return;
    Storage.saveBadges(this.achievements);
    this.updateBadgeShelf(newlyEarned);
  },
  setBadgeChallenge(value){
    const previous = new Set(badgeStatuses(this.achievements).filter(badge => badge.earned).map(badge => badge.id));
    this.achievements.challengeCharacters = normalizeBadgeChallenge(value);
    this.achievements = normalizeBadgeProgress(this.achievements);
    this.dom.badgeChallengeCharacters.value = this.achievements.challengeCharacters;
    const newlyEarned = badgeStatuses(this.achievements)
      .filter(badge => badge.earned && !previous.has(badge.id));
    Storage.saveBadges(this.achievements);
    this.updateBadgeShelf(newlyEarned);
    if(!newlyEarned.length){
      this.announceBadgeMessage(this.achievements.challengeCharacters
        ? `Challenge saved with ${Array.from(this.achievements.challengeCharacters).length} characters.`
        : 'Personal character challenge cleared.');
    }
  },

  updateProgress(){
    const pct = clamp(Math.round((this.engine.pos / Math.max(1, this.engine.text.length)) * 100), 0, 100);
    this.dom.lessonProgressPct.textContent = `${pct}%`;
    this.updateMilestoneProgress();
  },

  /* ----- overlay / pause / focus ----- */
  updateOverlay(){
    const d = this.dom, s = this.state;
    // First lesson visits and typing pauses show the veil. Editing and Command
    // mode remain visible so the lesson can be worked with.
    const veiled = (s === 'idle' && this.lessonIntro) ||
      (s === 'paused' && !this.commandMode && this.pauseReason !== 'edit' && this.pauseReason !== 'command');
    d.startCue.classList.toggle('hidden', !veiled);
    d.readyPill.classList.toggle('show', !this.editing && (s === 'ready' || s === 'idle'));
    d.readyPill.textContent = s === 'ready' ? 'Start typing' : 'Type to begin';
    d.caret.classList.toggle('idle', s === 'idle' || s === 'ready' || s === 'paused');
    const typingActive = s === 'running' || s === 'ready';
    d.typeBtn.classList.toggle('is-typing', typingActive);
    d.typeBtn.setAttribute('aria-label', typingActive ? 'Pause and enter Command mode' : 'Type');
    d.typeBtn.title = typingActive ? 'Pause and enter Command mode' : 'Type';
    if(s === 'idle'){
      d.startCueText.textContent = 'Type to reveal the text';
      d.startCueSub.textContent = 'or hit any key';
    } else if(s === 'paused'){
      const lead = {
        hidden: 'You switched tabs',
        window: 'You left the window',
        idle: "You've been idle for a while",
        blur: 'Typing focus was lost',
        command: 'Command mode'
      }[this.pauseReason];
      d.startCueText.textContent = 'Paused';
      d.startCueSub.textContent = this.pauseReason === 'command'
        ? 'Command mode — press t or click to return to typing'
        : lead ? `${lead} — press any key or click to continue` : 'Press any key or click to continue';
    }
  },

  /* ----- typing state machine -----
       idle      text is veiled; nothing can be typed yet
       ready     typing activated: text revealed, waiting for the first key (clock NOT running)
       running   clock running
       paused    clock stopped — by Command mode or automatically (below)
       finished  lesson complete

     Auto-pause fires on: tab hidden (visibilitychange / pagehide), window blur
     (alt-tab, clicking another app, devtools, the parent page of an embed),
     typing-field blur (clicking elsewhere on the page), and an idle watchdog
     (IDLE_PAUSE_MS without a keystroke). Away/idle time is excluded from the
     clock. Resuming is ALWAYS explicit — a click or a key — so coming back to
     the tab never restarts the clock under your hands, and the key that wakes
     it is swallowed rather than typed into text you can't see yet. */
  focusInput(){ this.dom.captureInput.focus({ preventScroll:true }); },
  activate(){
    if(this.editing){ this.focusInput(); return; } // a click while editing places the caret; it never resumes typing
    if(this.commandMode && this.state === 'paused' && this.pauseReason === 'command'){
      this.leaveCommandMode();
      return;
    }
    switch(this.state){
      case 'idle': this.beginReady(); break;
      case 'paused': this.resumeTyping(); break;
      case 'finished': this.restart(); break;
      default: this.focusInput();
    }
  },
  beginReady(){
    if(this.state !== 'idle') return;
    this.state = 'ready';
    this.updateOverlay();
    this.focusInput();
    this.syncMediaDeck();
    this.bus.dispatchEvent(new CustomEvent('ready'));
  },
  pauseTyping(reason, at){
    if(this.commandMode && this.readingStartedAt !== null &&
       (reason === 'blur' || reason === 'window' || reason === 'hidden')){
      this.stopReadingClock();
      this.stopTicker();
      this.updateStats();
    }
    if(this.state === 'paused'){
      // Blur and window-leave events arrive in either order; keep the more specific reason.
      if(this.pauseReason === 'blur' && (reason === 'window' || reason === 'hidden')){
        this.pauseReason = reason;
        this.updateOverlay();
      }
      return;
    }
    if(this.state !== 'running') return;
    this.engine.pause(at);
    this.state = 'paused';
    this.pauseReason = reason;
    this.activeRunPause = { startedAt:new Date().toISOString(), reason };
    this.stopTicker();
    this.updateStats();
    this.updateOverlay();
    this.pauseMediaVideo();
    this.bus.dispatchEvent(new CustomEvent('paused', { detail:{ reason } }));
  },
  resumeTyping(){
    if(this.state !== 'paused' || this.editing || this.commandMode) return;
    this.engine.resume();
    if(this.activeRunPause){
      const resumedAt = new Date().toISOString();
      this.runPauses.push({
        ...this.activeRunPause,
        resumedAt,
        durationMs:Math.max(0, Date.parse(resumedAt) - Date.parse(this.activeRunPause.startedAt))
      });
      this.activeRunPause = null;
    }
    this.state = 'running';
    this.pauseReason = null;
    this.lastKeyAt = performance.now(); // fresh start for the idle watchdog
    this.updateStats();
    this.startTicker();
    this.updateOverlay();
    this.syncMediaDeck();
    this.resumeMediaVideo();
    this.focusInput();
    this.bus.dispatchEvent(new CustomEvent('resumed'));
  },
  onGlobalKeydown(e){
    if(e.defaultPrevented || e.isComposing || typeof e.key !== 'string') return;
    const d = this.dom;
    const t = e.target;
    const escapeSwitchFocused = t === d.escapeSwitch;
    const inField = t !== d.captureInput && t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]');
    if(e.key === 'Escape' && !this.escapeCommands) return;
    if(e.key === 'Escape'){
      if(d.communityDashboard.open){
        e.preventDefault();
        d.communityDashboard.close();
        return;
      }
      if(d.importConflictScrim.classList.contains('open')){ this.finishImportConflict('skip'); return; }
      if(d.mediaScrim.classList.contains('open')){ this.closeMediaEditor(); return; }
      if(d.marksScrim.classList.contains('open')){ this.closeMarks(); return; }
      if(d.actionModalScrim.classList.contains('open')){ d.actionModalCancel.click(); return; }
      if(d.modalScrim.classList.contains('open')){ this.closeModal(); return; }
      if(d.completeOverlay.classList.contains('open')){ this.hideCompletion(); return; }
      if(d.drawer.classList.contains('open')){ this.closeDrawer(); return; }
    }
    if(t === d.mediaDeckVideo && e.key !== 'Escape') return;
    if(this.editing){
      if(e.key === 'Escape'){
        if(!escapeSwitchFocused && t !== d.captureInput && t && t.closest && t.closest('button, a, input, textarea, select, [contenteditable="true"]')) return;
        e.preventDefault();
        this.endInlineEdit(true);
        return;
      }
      // focus drifted (a click elsewhere): any plain key brings it back, and lands in the text
      if(t !== d.captureInput && !(t && t.closest && t.closest('input, textarea, select, [contenteditable="true"], button, a'))) this.focusInput();
      return;
    }
    if(this.commandMode && (inField || (e.key === 'Escape' && escapeSwitchFocused))){ this.handleCommandKeydown(e); return; }
    if(e.key === 'Escape' && escapeSwitchFocused && this.state === 'paused' && this.pauseReason === 'blur'){
      e.preventDefault();
      this.enterCommandMode(true);
      return;
    }
    if(this.state === 'running'){
      if(e.key === 'Escape'){
        if(!escapeSwitchFocused && t !== d.captureInput && t && t.closest && t.closest('button, a, input, textarea, select, [contenteditable="true"]')) return;
        e.preventDefault();
        this.enterCommandMode();
      }
      return;
    }
    if(this.state === 'ready' && e.key === 'Escape'){
      if(!escapeSwitchFocused && t !== d.captureInput && t && t.closest && t.closest('button, a, input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      this.enterCommandMode();
      return;
    }
    if(this.state === 'finished' && e.key === 'Escape' && this.pendingDeletions.length){
      e.preventDefault();
      this.enterCommandMode();
      return;
    }
    if(this.state === 'finished') return;
    if(e.ctrlKey || e.metaKey || e.altKey) return;
    if(d.modalScrim.classList.contains('open') || d.actionModalScrim.classList.contains('open') || d.marksScrim.classList.contains('open') ||
       d.importConflictScrim.classList.contains('open') || d.mediaScrim.classList.contains('open') ||
       d.completeOverlay.classList.contains('open') || d.drawer.classList.contains('open') || d.communityDashboard.open) return;
    if(t !== d.captureInput && t && t.closest){
      if(inField) return;
      if(t.closest('button, a') && (e.key === ' ' || e.key === 'Enter')) return; // focused buttons keep their Space/Enter
    }
    if(!(e.key.length === 1 || e.key === 'Enter' || e.key === 'Dead')) return; // printable keys (and dead keys) only
    if(this.state === 'idle'){
      if(e.key === 'Enter') e.preventDefault();
      this.beginReady();
    }
    else if(this.state === 'paused'){ e.preventDefault(); this.resumeTyping(); }
    else if(this.state === 'ready' && t !== d.captureInput){
      if(e.key === 'Enter') e.preventDefault();
      this.focusInput(); // the key itself falls through into the field
    }
  },
  onBlurInput(){
    this.composing = false;
    this.textView.setComposing(null, false);
    this.pauseTyping('blur');
  },
  startTicker(){
    this.stopTicker();
    this.timerHandle = setInterval(() => {
      if(this.state === 'running'){
        // Idle watchdog: walked away without leaving the window? Pause, back-dated to the last keystroke.
        if(IDLE_PAUSE_MS > 0 && performance.now() - this.lastKeyAt > IDLE_PAUSE_MS){
          this.pauseTyping('idle', this.lastKeyAt);
          return;
        }
        this.updateStats();
      } else if(this.commandMode && this.state === 'paused'){
        this.updateStats();
      }
    }, 250);
  },
  stopTicker(){
    if(this.timerHandle){ clearInterval(this.timerHandle); this.timerHandle = null; }
  },

  /* ----- input handling ----- */
  handleChar(ch){ this.engine.typeChar(ch); },
  handleBackspace(){ this.engine.backspace(); },

  /* ----- completion overlay ----- */
  showCompletion(stats){
    this.dom.completeLessonTitle.textContent = this.currentLesson.title;
    this.dom.completeWpm.textContent = '0';
    this.dom.completeAcc.textContent = stats.accuracy + '%';
    this.dom.completeTime.textContent = formatTime(stats.elapsedMs);
    // count up wpm for a little juice
    const target = stats.wpm;
    const start = performance.now();
    const dur = prefersReducedMotion() ? 0 : 500;
    const step = (now) => {
      const t = dur ? clamp((now-start)/dur, 0, 1) : 1;
      this.dom.completeWpm.textContent = String(Math.round(target*t));
      if(t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);

    const objectives = this.currentLesson.objectives || defaultObjectives(this.currentLesson.targetWPM, this.currentLesson.targetAccuracy);
    this.dom.objectivesList.innerHTML = '';
    objectives.forEach(spec => {
      const met = evaluateObjective(spec, stats);
      const li = document.createElement('li');
      li.className = met ? 'obj-met' : 'obj-missed';
      li.textContent = spec.label;
      this.dom.objectivesList.appendChild(li);
    });

    this.dom.completeOverlay.classList.add('open');
    this.dom.confettiLayer.innerHTML = '';
    spawnConfetti(this.dom.confettiLayer);
  },
  hideCompletion(){
    this.dom.completeOverlay.classList.remove('open');
    this.dom.confettiLayer.innerHTML = '';
    this.completedLessonRun = null;
  },
  exportCompletedLessonStats(){
    const run = this.completedLessonRun;
    if(!run) return;
    const storedStats = Storage.loadStats();
    const lessonStats = isRecord(storedStats) && isRecord(storedStats[run.lessonId])
      ? { ...storedStats[run.lessonId] }
      : null;
    const data = {
      format:'pomoudying-completed-lesson-stats.v1',
      exportedAt:new Date().toISOString(),
      lesson:{
        id:run.lessonId,
        title:run.lessonTitle,
        courseTitle:run.courseTitle,
        targetWpm:run.targetWpm,
        targetAccuracy:run.targetAccuracy
      },
      lessonStats,
      completedRun:{
        startedAt:run.startedAt,
        completedAt:run.completedAt,
        stats:{ ...run.stats },
        checkpoints:run.checkpoints,
        pauses:run.pauses
      }
    };
    const filenameTitle = String(run.lessonTitle || 'lesson').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'lesson';
    const date = String(run.completedAt || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    this.downloadJson(JSON.stringify(data, null, 2), `pomoudying-${filenameTitle}-${date}-stats.json`);
  },
  updateUserIdDisplay(){
    const userId = this.identity ? this.identity.userId : '';
    this.dom.userIdValue.textContent = userId;
    this.dom.userIdCopyBtn.title = userId ? 'Click to copy your user ID' : 'User ID unavailable';
    this.dom.userIdCopyBtn.setAttribute('aria-label', userId ? `Copy user ID ${userId}` : 'User ID unavailable');
    this.dom.userIdRegenerateBtn.disabled = !userId || this.regeneratingUserId === true;
  },
  async copyUserId(){
    const userId = this.identity && this.identity.userId;
    if(!userId) return;
    this.showPill('edit', await this.copyText(userId)
      ? `Copied user ID: ${userId}`
      : 'Could not copy user ID', 1600);
  },
  async regenerateUserId(){
    const previousUserId = this.identity && this.identity.userId;
    if(!previousUserId || this.regeneratingUserId) return;
    this.regeneratingUserId = true;
    this.updateUserIdDisplay();
    try{
      let nextUserId;
      try{
        nextUserId = await derivedVisitorId();
        if(nextUserId === previousUserId) nextUserId = await derivedVisitorId();
      }catch(e){
        console.warn('Pomoudying: could not generate a new user ID', e);
        await this.showNotice('Could not generate user ID', 'A new ID could not be generated from this browser context.');
        return;
      }
      const identity = {
        ...this.identity,
        userId:nextUserId,
        idGeneratedAt:new Date().toISOString(),
        previousUserId,
        persistent:true
      };
      if(!Storage.saveIdentity(identity)){
        await this.showNotice('Could not save user ID', 'The existing ID was kept because browser storage could not save the replacement.');
        return;
      }
      this.identity = identity;
      if(!Storage.reassignRunHistoryUserId(previousUserId, nextUserId)){
        await this.showNotice('User ID changed', 'The new ID is saved. Local run history could not be relinked yet; Pomoudying will retry on the next visit.');
        return;
      }
      delete identity.previousUserId;
      if(!Storage.saveIdentity(identity)){
        identity.previousUserId = previousUserId;
        await this.showNotice('User ID changed', 'The new ID and local run history are saved. Cleanup will retry on the next visit.');
        return;
      }
      this.showPill('edit', 'Generated a new user ID from this browser context', 1800);
    }finally{
      this.regeneratingUserId = false;
      this.updateUserIdDisplay();
    }
  },
  updateGlobalStats(){
    if(!this.dom.globalStats) return;
    const stats = collectGlobalStats(Storage.loadStats());
    this.globalAvgWpm = stats.avgWpm;
    this.dom.globalWpm.textContent = stats.avgWpm === null ? '—' : String(stats.avgWpm);
    this.dom.globalAcc.textContent = stats.avgAccuracy === null ? '—' : `${stats.avgAccuracy}%`;
    this.dom.globalRuns.textContent = stats.runs.toLocaleString();
    this.dom.globalStats.classList.toggle('is-empty', !stats.lessons);
    const description = describeGlobalStats(stats);
    this.dom.globalStats.title = description;
    this.dom.globalStats.setAttribute('aria-label', description);
    this.updateGlobalLessonProgress();
    this.updateLessonStats();
    if(this.engine) this.updateStats();
  },
  openCommunityDashboard(){
    const peersById = new Map();
    [...this.staticPeerStats, ...Storage.loadOtherUserStats()].forEach(peer => {
      if(!isRecord(peer) || typeof peer.userId !== 'string' ||
         !peer.userId || peer.userId === this.identity.userId) return;
      const current = peersById.get(peer.userId);
      peersById.set(peer.userId, current ? mergePeerStats(current, peer) : peer);
    });

    const recordsFrom = raw => {
      if(Array.isArray(raw)) return raw.filter(isRecord);
      if(!isRecord(raw)) return [];
      return Object.entries(raw).filter(([, value]) => isRecord(value))
        .map(([id, value]) => ({ id, ...value }));
    };
    const sum = values => values.reduce((total, value) => {
      const next = total + value;
      return Number.isFinite(next) ? next : Number.MAX_SAFE_INTEGER;
    }, 0);
    const strokeInsights = buildCommunityStrokeInsights(Array.from(peersById.values()));
    const peers = Array.from(peersById.values()).map(peer => {
      const strokeStats = strokeInsights.profileStats.get(peer.userId) || {
        firstStrokeClaims:0, accentGlyphs:0, hasStrokeReports:false
      };
      const summary = isRecord(peer.summary) ? peer.summary : {};
      const runSummary = isRecord(peer.runSummary) ? peer.runSummary : {};
      const runRecords = Array.isArray(peer.runs) ? peer.runs.filter(isRecord) : [];
      const sumRunField = field => {
        const values = runRecords.map(run => finiteStat(run.stats && run.stats[field])).filter(value => value !== null);
        return values.length ? sum(values) : null;
      };
      const aggregateOrRunValue = (aggregateKey, runKey) => {
        const aggregate = finiteStat(runSummary[aggregateKey]);
        return aggregate !== null ? Math.max(0, aggregate) : sumRunField(runKey);
      };
      const courseStats = recordsFrom(peer.courseStats);
      const courseRowsById = new Map();
      const addCourse = (course, hasStats = false) => {
        if(!isRecord(course)) return;
        const id = typeof course.courseId === 'string' && course.courseId
          ? course.courseId
          : typeof course.id === 'string' && course.id
            ? course.id
            : typeof course.title === 'string' ? course.title.trim().toLowerCase() : '';
        if(!id) return;
        const row = courseRowsById.get(id) || {
          id,
          title:typeof course.title === 'string' && course.title.trim() ? course.title.trim() : id,
          runs:0,
          lessonIds:new Set()
        };
        if(hasStats){
          const count = finiteStat(course.runCount);
          if(count !== null) row.runs = Math.max(row.runs, Math.max(0, count));
        }
        if(Array.isArray(course.lessonIds)) course.lessonIds.forEach(lessonId => {
          if(typeof lessonId === 'string' && lessonId) row.lessonIds.add(lessonId);
        });
        courseRowsById.set(id, row);
      };
      (Array.isArray(peer.courses) ? peer.courses : []).forEach(course => addCourse(course));
      courseStats.forEach(course => addCourse(course, true));
      runRecords.forEach(run => {
        if(!run.courseId) return;
        const row = courseRowsById.get(run.courseId) || {
          id:run.courseId,
          title:typeof run.courseTitle === 'string' && run.courseTitle ? run.courseTitle : run.courseId,
          runs:0,
          lessonIds:new Set()
        };
        row.detailedRuns = (row.detailedRuns || 0) + 1;
        if(typeof run.lessonId === 'string' && run.lessonId) row.lessonIds.add(run.lessonId);
        courseRowsById.set(run.courseId, row);
      });
      const lessonRowsById = new Map();
      const addLesson = (lessonId, lesson) => {
        if(typeof lessonId !== 'string' || !lessonId || !isRecord(lesson)) return;
        const row = lessonRowsById.get(lessonId) || {
          id:lessonId,
          title:typeof lesson.title === 'string' && lesson.title.trim() ? lesson.title.trim() : lessonId,
          runs:0,
          bestWpm:null
        };
        const bestWpm = finiteStat(lesson.bestWpm ?? lesson.wpm ?? lesson.averageWpm);
        const runs = finiteStat(lesson.runCount ?? lesson.attempts);
        if(bestWpm !== null && bestWpm > 0) row.bestWpm = row.bestWpm === null ? bestWpm : Math.max(row.bestWpm, bestWpm);
        if(runs !== null) row.runs = Math.max(row.runs, Math.max(0, runs));
        if(Array.isArray(lesson.courseIds)) lesson.courseIds.forEach(id => {
          if(typeof id === 'string' && id) row.courseIds = new Set([...(row.courseIds || []), id]);
        });
        lessonRowsById.set(lessonId, row);
      };
      [peer.lessonStats, peer.lessonRunStats].forEach(section => {
        recordsFrom(section).forEach(lesson => {
          const id = lesson.id || lesson.lessonId;
          if(typeof id === 'string') addLesson(id, lesson);
        });
      });
      runRecords.forEach(run => {
        if(typeof run.lessonId !== 'string' || !run.lessonId) return;
        const row = lessonRowsById.get(run.lessonId) || {
          id:run.lessonId,
          title:typeof run.lessonTitle === 'string' && run.lessonTitle ? run.lessonTitle : run.lessonId,
          runs:0,
          bestWpm:null
        };
        row.detailedRuns = (row.detailedRuns || 0) + 1;
        const wpm = finiteStat(run.stats && run.stats.wpm);
        if(wpm !== null && wpm > 0) row.bestWpm = row.bestWpm === null ? wpm : Math.max(row.bestWpm, wpm);
        lessonRowsById.set(run.lessonId, row);
      });
      const lessonRows = Array.from(lessonRowsById.values()).map(lesson => ({
        ...lesson,
        runs:Math.max(lesson.runs, lesson.detailedRuns || 0)
      }));
      const runCountValue = finiteStat(runSummary.runCount);
      const reportedRuns = finiteStat(summary.runs);
      const runCount = Math.max(0, Math.round(runCountValue !== null
        ? runCountValue
        : reportedRuns !== null ? reportedRuns : runRecords.length));
      const errors = aggregateOrRunValue('errors', 'errors');
      const keystrokes = aggregateOrRunValue('keystrokes', 'keystrokes');
      const runWpm = runRecords.map(run => finiteStat(run.stats && run.stats.wpm)).filter(value => value !== null && value > 0);
      const lessonWpm = lessonRows.map(lesson => lesson.bestWpm).filter(value => value !== null);
      const summaryWpm = finiteStat(summary.bestWpm);
      const bestWpm = summaryWpm !== null && summaryWpm > 0
        ? summaryWpm
        : [...runWpm, ...lessonWpm].reduce((best, value) => Math.max(best, value), 0) || null;
      const accuracyValues = [runSummary.averageAccuracy, summary.avgAccuracy]
        .map(finiteStat).filter(value => value !== null && value >= 0 && value <= 100);
      const averageAccuracy = accuracyValues.length ? accuracyValues[0] : null;
      const runTimes = runRecords.map(run => parseArchiveTimestamp(run.completedAt))
        .filter(value => value !== null);
      const paceRuns = runRecords.map(run => {
        const wpm = finiteStat(run.stats && run.stats.wpm);
        const targetWpm = finiteStat(run.targetWpm);
        return wpm !== null && targetWpm !== null && targetWpm > 0 ? { wpm, targetWpm } : null;
      }).filter(Boolean);
      const cleanStreakValues = [
        finiteStat(runSummary.longestCleanStreak),
        finiteStat(summary.longestCleanStreak),
        ...runRecords.map(run => finiteStat(run.stats && run.stats.longestCleanStreak))
      ].filter(value => Number.isSafeInteger(value) && value >= 0);
      const longestCleanStreak = cleanStreakValues.reduce((best, value) => Math.max(best, value), 0);
      const courseRows = Array.from(courseRowsById.values()).map(course => ({
        ...course,
        runs:Math.max(course.runs, course.detailedRuns || 0)
      }));
      const hasArchive = Object.keys(summary).length > 0 || Object.keys(runSummary).length > 0 ||
        courseRows.length > 0 || lessonRows.length > 0;
      const hasReportedActivity = (finiteStat(summary.lessons) || 0) > 0 ||
        (finiteStat(summary.runs) || 0) > 0 || (finiteStat(runSummary.runCount) || 0) > 0 || lessonRows.length > 0;
      return {
        userId:peer.userId,
        runs:runCount,
        bestWpm,
        averageAccuracy,
        longestCleanStreak:cleanStreakValues.length ? longestCleanStreak : null,
        courseCount:courseRows.length,
        typingTimeMs:aggregateOrRunValue('totalTypingTimeMs', 'elapsedMs'),
        errors,
        keystrokes,
        errorRate:errors !== null && keystrokes !== null && keystrokes > 0 ? errors / keystrokes * 1000 : null,
        detailedRunCount:runRecords.length,
        paceRuns,
        earliestRunAt:runTimes.length ? Math.min(...runTimes) : null,
        latestRunAt:runTimes.length ? Math.max(...runTimes) : null,
        courseRows,
        lessonRows,
        ...strokeStats,
        fossil:runRecords.length === 0 && hasArchive && hasReportedActivity
      };
    });

    const totalRuns = sum(peers.map(peer => peer.runs));
    const knownTimes = peers.map(peer => peer.typingTimeMs).filter(value => value !== null);
    const totalTypingTimeMs = sum(knownTimes);
    const knownErrors = peers.map(peer => peer.errors).filter(value => value !== null);
    const totalErrors = sum(knownErrors);
    const bestWpm = peers.map(peer => peer.bestWpm).filter(value => value !== null).reduce((best, value) => Math.max(best, value), 0);
    const lessonArchive = new Map();
    const courseArchive = new Map();
    peers.forEach(peer => {
      peer.courseRows.forEach(course => {
        const row = courseArchive.get(course.id) || {
          id:course.id, title:course.title, runs:0, users:new Set(), lessonIds:new Set()
        };
        row.runs = sum([row.runs, course.runs]);
        row.users.add(peer.userId);
        course.lessonIds.forEach(lessonId => row.lessonIds.add(lessonId));
        if(row.title === row.id && course.title !== course.id) row.title = course.title;
        courseArchive.set(course.id, row);
      });
      peer.lessonRows.forEach(lesson => {
        const row = lessonArchive.get(lesson.id) || {
          id:lesson.id, title:lesson.title, bestWpm:null, runs:0, users:new Set()
        };
        if(lesson.bestWpm !== null) row.bestWpm = row.bestWpm === null ? lesson.bestWpm : Math.max(row.bestWpm, lesson.bestWpm);
        row.runs = sum([row.runs, lesson.runs]);
        row.users.add(peer.userId);
        if(row.title === row.id && lesson.title !== lesson.id) row.title = lesson.title;
        lessonArchive.set(lesson.id, row);
      });
    });
    const courseRows = Array.from(courseArchive.values())
      .sort((a, b) => b.runs - a.runs || b.users.size - a.users.size || a.title.localeCompare(b.title))
      .slice(0, 8);
    const lessonRows = Array.from(lessonArchive.values())
      .filter(lesson => lesson.bestWpm !== null)
      .sort((a, b) => b.bestWpm - a.bestWpm || b.runs - a.runs || a.title.localeCompare(b.title))
      .slice(0, 8);
    this.communityPeers = peers;
    this.renderCommunityArchiveHighlights(peers, this.achievements.longestCleanStreak);
    this.renderCommunityStrokeArchive(strokeInsights);
    const metrics = [
      { label:'archive learners', value:peers.length, format:value => Math.round(value).toLocaleString() },
      { label:'top WPM', value:bestWpm, format:value => Math.round(value).toLocaleString() },
      { label:'reported runs', value:totalRuns, format:value => Math.round(value).toLocaleString() },
      { label:'reported errors', value:totalErrors, format:value => Math.round(value).toLocaleString() },
      { label:'known first traces', value:strokeInsights.firstReports.length, format:value => Math.round(value).toLocaleString() },
      { label:'accent glyphs found', value:strokeInsights.discoveredAccentGlyphs, format:value => `${Math.round(value)} / ${strokeInsights.accentTrail.length}` },
      { label:'practice hours', value:totalTypingTimeMs / 3600000, format:value => value.toLocaleString(undefined, { maximumFractionDigits:1 }) },
      { label:'streak reports', value:peers.filter(peer => Number.isFinite(peer.longestCleanStreak)).length, format:value => Math.round(value).toLocaleString() },
      { label:'fossil snapshots', value:peers.filter(peer => peer.fossil).length, format:value => Math.round(value).toLocaleString() }
    ];
    this.dom.communityDashboardMetrics.replaceChildren();
    metrics.forEach(metric => {
      const card = document.createElement('div');
      card.className = 'community-metric';
      const value = document.createElement('strong');
      value.className = 'community-metric-value';
      if(metric.value !== null){
        value.dataset.countup = String(metric.value || 0);
        value.dataset.format = metric.label;
      }
      value.textContent = metric.value === null ? '—' : metric.format(0);
      const label = document.createElement('span');
      label.textContent = metric.label;
      card.append(value, label);
      this.dom.communityDashboardMetrics.appendChild(card);
    });

    this.dom.communityFossilCount.textContent = `${peers.filter(peer => peer.fossil).length} fossil snapshot${peers.filter(peer => peer.fossil).length === 1 ? '' : 's'}`;
    this.renderCommunityLeaderboard();

    this.dom.communityDashboardCourses.replaceChildren();
    courseRows.forEach((course, index) => {
      const item = document.createElement('li');
      item.className = 'community-course';
      const rank = document.createElement('span');
      rank.className = 'community-course-rank';
      rank.textContent = String(index + 1).padStart(2, '0');
      const title = document.createElement('span');
      title.className = 'community-course-title';
      title.textContent = course.title;
      title.title = course.id;
      const meta = document.createElement('small');
      const courseRuns = Math.round(course.runs);
      meta.textContent = courseRuns
        ? `${courseRuns.toLocaleString()} runs · ${course.users.size} learner${course.users.size === 1 ? '' : 's'}`
        : `${course.lessonIds.size} lesson${course.lessonIds.size === 1 ? '' : 's'} · archive`;
      item.append(rank, title, meta);
      this.dom.communityDashboardCourses.appendChild(item);
    });
    if(!courseRows.length){
      const empty = document.createElement('li');
      empty.className = 'community-empty';
      empty.textContent = peers.length
        ? 'No course records in these snapshots yet.'
        : 'Import a stats history to reveal course trails.';
      this.dom.communityDashboardCourses.appendChild(empty);
    }

    this.dom.communityDashboardLessons.replaceChildren();
    lessonRows.forEach((lesson, index) => {
      const item = document.createElement('li');
      item.className = 'community-lesson';
      const rank = document.createElement('span');
      rank.className = 'community-lesson-rank';
      rank.textContent = String(index + 1).padStart(2, '0');
      const title = document.createElement('span');
      title.className = 'community-lesson-title';
      title.textContent = lesson.title;
      title.title = lesson.id;
      const meta = document.createElement('small');
      meta.textContent = `${lesson.bestWpm.toLocaleString()} WPM · ${lesson.users.size} learner${lesson.users.size === 1 ? '' : 's'}`;
      item.append(rank, title, meta);
      this.dom.communityDashboardLessons.appendChild(item);
    });
    if(!lessonRows.length){
      const empty = document.createElement('li');
      empty.className = 'community-empty';
      empty.textContent = peers.length
        ? 'No lesson WPM records surfaced in these snapshots.'
        : 'The old lesson records are quiet for now.';
      this.dom.communityDashboardLessons.appendChild(empty);
    }

    const reducedMotion = prefersReducedMotion();
    this.dom.communityDashboardMetrics.querySelectorAll('[data-countup]').forEach(node => {
      const target = Number(node.dataset.countup);
      const metric = metrics.find(item => item.label === node.dataset.format);
      if(!metric || !Number.isFinite(target)) return;
      if(reducedMotion){
        node.textContent = metric.format(target);
        return;
      }
      const start = performance.now();
      const duration = 650;
      const tick = now => {
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        node.textContent = metric.format(target * eased);
        if(progress < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    if(!this.dom.communityDashboard.open) this.dom.communityDashboard.showModal();
  },
  renderCommunityLeaderboard(){
    const definitions = {
      wpm:{ label:'Top speed', caption:'Best reported WPM across imported histories.', value:peer => peer.bestWpm, format:value => `${value.toLocaleString()} WPM`, direction:-1 },
      accuracy:{ label:'Accuracy', caption:'Reported average accuracy; older snapshots may summarize a different practice window.', value:peer => peer.averageAccuracy, format:value => `${value.toLocaleString(undefined, { maximumFractionDigits:1 })}% avg.`, direction:-1 },
      streak:{ label:'Clean streak', caption:'Longest reported run of consecutive correct keystrokes; histories without a streak record are excluded.', value:peer => peer.longestCleanStreak, format:value => `${Math.round(value).toLocaleString()} clean keystrokes`, direction:-1 },
      errors:{ label:'Cleanest', caption:'Fewest errors per 1,000 keystrokes; histories without both counts are excluded.', value:peer => peer.errorRate, format:value => `${value.toLocaleString(undefined, { maximumFractionDigits:1 })} / 1k`, direction:1 },
      runs:{ label:'Most runs', caption:'Completed runs reported by each imported history.', value:peer => peer.runs > 0 ? peer.runs : null, format:value => `${Math.round(value).toLocaleString()} runs`, direction:-1 },
      time:{ label:'Practice time', caption:'Total recorded typing time; older aggregates without duration are excluded.', value:peer => peer.typingTimeMs > 0 ? peer.typingTimeMs : null, format:value => `${(value / 3600000).toLocaleString(undefined, { maximumFractionDigits:1 })} hr`, direction:-1 },
      strokes:{ label:'First strokes', caption:'First-known lesson/glyph reports by timestamp across the loaded snapshots; ties share credit.', value:peer => peer.firstStrokeClaims > 0 ? peer.firstStrokeClaims : null, format:value => `${Math.round(value).toLocaleString()} first traces`, direction:-1 },
      accents:{ label:'Accent path', caption:'Distinct accent glyphs with at least one exact reported stroke in this profile.', value:peer => peer.accentGlyphs > 0 ? peer.accentGlyphs : null, format:value => `${Math.round(value)} / ${ACCENT_TRAIL_CHARACTERS.size} glyphs`, direction:-1 }
    };
    const definition = definitions[this.communityLeaderboardMetric] || definitions.wpm;
    this.dom.communityRankTabs.querySelectorAll('[data-rank-by]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.rankBy === this.communityLeaderboardMetric));
    });
    this.dom.communityRankCaption.textContent = definition.caption;
    const ranked = this.communityPeers.map(peer => ({ peer, value:definition.value(peer) }))
      .filter(item => item.value !== null && Number.isFinite(item.value))
      .sort((a, b) => (a.value - b.value) * definition.direction || a.peer.userId.localeCompare(b.peer.userId));
    this.dom.communityPlayersCount.textContent = `${ranked.length} ranked · ${this.communityPeers.length} archive`;
    this.dom.communityDashboardPodium.replaceChildren();
    this.dom.communityDashboardLeaderboard.replaceChildren();
    ranked.slice(0, 3).forEach(({ peer, value }, index) => {
      const card = document.createElement('div');
      card.className = 'community-podium-card';
      card.style.setProperty('--podium-index', String(index));
      const medal = document.createElement('span');
      medal.className = 'community-podium-medal';
      medal.textContent = ['01 / GOLD', '02 / SILVER', '03 / BRONZE'][index];
      const id = document.createElement('code');
      id.textContent = peer.userId.length > 18 ? `${peer.userId.slice(0, 10)}…${peer.userId.slice(-5)}` : peer.userId;
      id.title = peer.userId;
      const score = document.createElement('strong');
      score.className = 'community-podium-value';
      score.textContent = definition.format(value);
      const detail = document.createElement('small');
      detail.textContent = this.communityLeaderboardMetric === 'strokes'
        ? `${peer.firstStrokeClaims} known first traces · ${peer.runs.toLocaleString()} runs`
        : this.communityLeaderboardMetric === 'accents'
          ? `${peer.accentGlyphs} exact accent glyphs · ${peer.runs.toLocaleString()} runs`
          : `${peer.runs.toLocaleString()} run${peer.runs === 1 ? '' : 's'} · ${peer.courseCount} course${peer.courseCount === 1 ? '' : 's'}`;
      card.append(medal, id, score, detail);
      this.dom.communityDashboardPodium.appendChild(card);
    });
    if(!ranked.length){
      const empty = document.createElement('p');
      empty.className = 'community-empty';
      empty.textContent = this.communityPeers.length
        ? 'No imported history has this metric yet. Older snapshots may preserve only partial aggregates.'
        : 'No imported histories yet. Use Import stats above to start the arcade.';
      this.dom.communityDashboardPodium.appendChild(empty);
    }
    ranked.slice(3, 8).forEach(({ peer, value }, index) => {
      const item = document.createElement('li');
      item.className = 'community-player';
      item.style.setProperty('--player-index', String(index));
      const rank = document.createElement('span');
      rank.className = 'community-player-rank';
      rank.textContent = String(index + 4).padStart(2, '0');
      const details = document.createElement('span');
      details.className = 'community-player-details';
      const id = document.createElement('code');
      id.textContent = peer.userId.length > 18 ? `${peer.userId.slice(0, 10)}…${peer.userId.slice(-5)}` : peer.userId;
      id.title = peer.userId;
      const detail = document.createElement('small');
      detail.textContent = this.communityLeaderboardMetric === 'strokes'
        ? `${peer.firstStrokeClaims} known first traces · ${peer.runs.toLocaleString()} runs`
        : this.communityLeaderboardMetric === 'accents'
          ? `${peer.accentGlyphs} exact accent glyphs · ${peer.runs.toLocaleString()} runs`
          : `${peer.runs.toLocaleString()} runs · ${peer.courseCount} courses`;
      details.append(id, detail);
      if(peer.fossil){
        const fossil = document.createElement('span');
        fossil.className = 'community-fossil-badge';
        fossil.textContent = 'FOSSIL';
        details.appendChild(fossil);
      }
      const score = document.createElement('span');
      score.className = 'community-player-score';
      score.textContent = definition.format(value);
      item.append(rank, details, score);
      this.dom.communityDashboardLeaderboard.appendChild(item);
    });
  },
  renderCommunityStrokeArchive(insight){
    const shortId = userId => userId.length > 18 ? `${userId.slice(0, 10)}…${userId.slice(-5)}` : userId;
    const formatGlyph = character => character === '\n' ? '↵ newline' : character === '\t' ? '⇥ tab' : character === ' ' ? 'space' : character;
    this.dom.communityStrokeProfiles.textContent = `${insight.reportingProfiles.toLocaleString()} reporting profile${insight.reportingProfiles === 1 ? '' : 's'} · ${insight.totalAttempts.toLocaleString()} reported attempts`;

    const lessonTitles = new Map(this.getAllCourses().flatMap(course =>
      course.lessons.map(lesson => [lesson.id, lesson.title])));
    this.dom.communityFirstStrokeList.replaceChildren();
    insight.firstReports.slice(0, 6).forEach((report, index) => {
      const item = document.createElement('li');
      item.className = 'community-stroke-entry';
      const glyph = document.createElement('strong');
      glyph.className = 'community-stroke-glyph';
      glyph.textContent = formatGlyph(report.character);
      const detail = document.createElement('span');
      detail.className = 'community-stroke-detail';
      const lesson = document.createElement('strong');
      lesson.textContent = lessonTitles.get(report.lessonId) || report.lessonId;
      lesson.title = report.lessonId;
      const meta = document.createElement('small');
      const date = new Date(report.reportedAt).toLocaleDateString(undefined, { dateStyle:'medium' });
      const reporters = report.userIds.map(shortId).join(', ');
      meta.textContent = `${reporters} · ${date}${report.userIds.length > 1 ? ' · tied' : ''}`;
      detail.append(lesson, meta);
      const rank = document.createElement('span');
      rank.className = 'community-stroke-rank';
      rank.textContent = String(index + 1).padStart(2, '0');
      item.append(rank, glyph, detail);
      this.dom.communityFirstStrokeList.appendChild(item);
    });
    if(!insight.firstReports.length){
      const empty = document.createElement('li');
      empty.className = 'community-empty';
      empty.textContent = 'No dated stroke reports in the loaded snapshots yet.';
      this.dom.communityFirstStrokeList.appendChild(empty);
    }

    this.dom.communityStrokeMisses.replaceChildren();
    insight.missLeaders.forEach((miss, index) => {
      const item = document.createElement('li');
      item.className = 'community-stroke-entry community-miss-entry';
      const rank = document.createElement('span');
      rank.className = 'community-stroke-rank';
      rank.textContent = String(index + 1).padStart(2, '0');
      const glyph = document.createElement('strong');
      glyph.className = 'community-stroke-glyph';
      glyph.textContent = formatGlyph(miss.character);
      const detail = document.createElement('span');
      detail.className = 'community-stroke-detail';
      const weight = document.createElement('strong');
      weight.textContent = `${(Math.round(miss.mistakeWeight * 100) / 100).toLocaleString()} miss points`;
      const meta = document.createElement('small');
      meta.textContent = `${miss.misses.toLocaleString()} imperfect attempts · ${miss.profileCount} profile${miss.profileCount === 1 ? '' : 's'} · ${miss.lessonCount} lesson${miss.lessonCount === 1 ? '' : 's'}`;
      detail.append(weight, meta);
      item.append(rank, glyph, detail);
      this.dom.communityStrokeMisses.appendChild(item);
    });
    if(!insight.missLeaders.length){
      const empty = document.createElement('li');
      empty.className = 'community-empty';
      empty.textContent = 'No imperfect-stroke reports in the loaded snapshots yet.';
      this.dom.communityStrokeMisses.appendChild(empty);
    }

    const accentTotal = insight.accentTrail.length;
    const discovered = insight.discoveredAccentGlyphs;
    this.dom.communityAccentSummary.textContent = `${discovered} / ${accentTotal} glyphs collected exactly by at least one archive profile.`;
    this.dom.communityAccentTrack.setAttribute('aria-valuemax', String(Math.max(1, accentTotal)));
    this.dom.communityAccentTrack.setAttribute('aria-valuenow', String(discovered));
    this.dom.communityAccentTrack.setAttribute('aria-valuetext', `${discovered} of ${accentTotal} accent glyphs have an exact stroke report in the loaded snapshots`);
    this.dom.communityAccentFill.style.width = `${accentTotal ? Math.round(discovered / accentTotal * 100) : 0}%`;
    this.dom.communityAccentGlyphs.replaceChildren();
    insight.accentTrail.forEach(glyphData => {
      const glyph = document.createElement('span');
      glyph.className = 'community-accent-glyph';
      glyph.classList.toggle('is-collected', glyphData.profileCount > 0);
      glyph.setAttribute('role', 'listitem');
      glyph.textContent = glyphData.character;
      glyph.title = `${glyphData.character} · ${glyphData.profileCount} exact profile report${glyphData.profileCount === 1 ? '' : 's'}`;
      this.dom.communityAccentGlyphs.appendChild(glyph);
    });
    const leader = insight.accentCollectors[0];
    this.dom.communityAccentLeader.textContent = leader
      ? `Accent path leader: ${shortId(leader.userId)} · ${leader.glyphs} / ${accentTotal} glyphs`
      : 'No exact accent collections in these snapshots yet.';
  },
  renderCommunityArchiveHighlights(peers, localCleanStreak){
    const insight = buildCommunityArchiveInsights(peers, localCleanStreak);
    const formatDate = value => value === null || !Number.isFinite(value)
      ? '' : new Date(value).toLocaleString(undefined, { dateStyle:'medium', timeStyle:'short' });
    const formatAwardValue = award => {
      if(award.value === null) return '';
      if(award.format === 'wpm') return `${Math.round(award.value).toLocaleString()} WPM`;
      if(award.format === 'accuracy') return `${award.value.toLocaleString(undefined, { maximumFractionDigits:1 })}% average`;
      if(award.format === 'errorRate') return `${award.value.toLocaleString(undefined, { maximumFractionDigits:1 })} errors / 1,000 keys`;
      if(award.format === 'runs') return `${Math.round(award.value).toLocaleString()} reported runs`;
      if(award.format === 'cleanStreak') return `${Math.round(award.value).toLocaleString()} error-free keystrokes`;
      return 'Dated completed run';
    };
    this.dom.communityDashboardAwards.replaceChildren();
    insight.awards.forEach(award => {
      const card = document.createElement('article');
      card.className = 'community-award';
      const mark = document.createElement('span');
      mark.className = 'community-award-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '✦';
      const details = document.createElement('div');
      details.className = 'community-award-details';
      const title = document.createElement('strong');
      title.textContent = award.label;
      details.appendChild(title);
      if(award.holders.length){
        award.holders.forEach(holder => {
          const user = document.createElement('code');
          user.textContent = holder.userId.length > 18 ? `${holder.userId.slice(0, 10)}…${holder.userId.slice(-5)}` : holder.userId;
          user.title = holder.userId;
          details.appendChild(user);
        });
        const value = document.createElement('small');
        value.textContent = formatAwardValue(award);
        details.appendChild(value);
        const date = award.holders[0].date;
        if(date !== null){
          const when = document.createElement('small');
          when.textContent = formatDate(date);
          details.appendChild(when);
        }
      }else{
        const empty = document.createElement('small');
        empty.textContent = 'No matching record in these snapshots.';
        details.appendChild(empty);
      }
      card.append(mark, details);
      this.dom.communityDashboardAwards.appendChild(card);
    });

    this.dom.communityDashboardCoverage.replaceChildren();
    insight.coverage.forEach(item => {
      const row = document.createElement('div');
      row.className = 'community-coverage-item';
      const heading = document.createElement('div');
      heading.className = 'community-coverage-head';
      const label = document.createElement('span');
      label.textContent = item.label;
      const value = document.createElement('strong');
      value.textContent = insight.total ? `${item.percent}% · ${item.count}/${insight.total}` : '—';
      heading.append(label, value);
      const track = document.createElement('span');
      track.className = 'community-coverage-track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', `${item.label} coverage`);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(item.percent ?? 0));
      track.setAttribute('aria-valuetext', insight.total ? `${item.percent}% of ${insight.total} archive learners` : 'No archive learners');
      const fill = document.createElement('span');
      fill.style.width = `${item.percent ?? 0}%`;
      track.appendChild(fill);
      row.append(heading, track);
      this.dom.communityDashboardCoverage.appendChild(row);
    });

    this.dom.communityDashboardInsights.replaceChildren();
    const accuracy = document.createElement('p');
    accuracy.textContent = insight.accuracyProfiles
      ? `95%+ reported average accuracy: ${insight.highAccuracyCount}/${insight.accuracyProfiles} profiles (${insight.highAccuracyPercent}%).`
      : 'Accuracy insight unavailable: no profile reports an average.';
    const pace = document.createElement('p');
    pace.textContent = insight.paceRuns.eligible
      ? `Detailed runs meeting their lesson target: ${insight.paceRuns.target}/${insight.paceRuns.eligible} (${Math.round(insight.paceRuns.target / insight.paceRuns.eligible * 100)}%); at 120% or more: ${insight.paceRuns.great}/${insight.paceRuns.eligible} (${Math.round(insight.paceRuns.great / insight.paceRuns.eligible * 100)}%).`
      : 'Target-pace insight unavailable: no detailed run has both WPM and a lesson target.';
    const shadow = document.createElement('p');
    shadow.textContent = insight.cleanStreakShadow;
    this.dom.communityDashboardInsights.append(accuracy, pace, shadow);
  },
  saveBestStats(stats){
    const stored = Storage.loadStats();
    const all = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    const prev = all[this.currentLesson.id] && typeof all[this.currentLesson.id] === 'object' ? all[this.currentLesson.id] : {};
    const prevWpm = finiteStat(prev.bestWpm) || 0;
    const prevAcc = finiteStat(prev.bestAccuracy) || 0;
    const prevAttempts = finiteStat(prev.attempts) || 0;
    all[this.currentLesson.id] = {
      bestWpm: Math.max(prevWpm, stats.wpm),
      bestAccuracy: Math.max(prevAcc, stats.accuracy),
      attempts: prevAttempts + 1,
      lastAt: Date.now()
    };
    Storage.saveStats(all);
    this.updateGlobalStats();
  },

  /* ----- reading the hidden typing field -----
     Diffs the field against engine.pos (the single source of truth). Dead keys
     are the subtle part: pressing ´ leaves a bare accent in the field until its
     vowel arrives. Judging that now flashes a red mistake which turns green a
     beat later, so while a composition is open and all that's pending is an
     accent, we hold off and show a neutral "pending" mark on the letter. */
  syncFromInput(isComposing){
    const d = this.dom;
    if(this.editing){ this.onEditInput(); return; } // the field holds the lesson text right now, not typing
    if(this.engine.finished){ d.captureInput.value = ''; this.shadowValue = ''; return; }
    // Not accepting keystrokes (text still veiled, or paused): put the field back as it was.
    if(this.state === 'idle' || this.state === 'paused'){ d.captureInput.value = this.shadowValue; return; }
    const raw = d.captureInput.value;
    const val = raw.normalize('NFC'); // "a" + combining acute -> "á": one visible letter, one character
    if(val !== raw) d.captureInput.value = val;
    const current = this.engine.pos;
    const tail = val.slice(current);
    if(isComposing && tail && ACCENT_ONLY.test(tail)){
      if(!this.textView.composingEl) this.sound.playKey({}); // the dead key is a real keypress: it should click
      this.textView.setComposing(current, true);
      this.hintNext('base'); // now point at the vowel
      return;
    }
    this.textView.setComposing(null, false);
    const target = val.length;
    if(target > current){
      for(const ch of tail) this.handleChar(ch);
    } else if(target < current){
      for(let i = 0; i < current - target; i++) this.handleBackspace();
    }
    this.shadowValue = d.captureInput.value;
    this.saveCursorPosition();
    this.hintNext();
  },

  saveCursorPosition(){
    if(!this.currentLesson || !this.engine || this.engine.finished) return;
    const typedRanges = this.lessonMilestones.length
      ? compactLessonTypedPositions(this.lessonTypedPositions)
      : null;
    if(this.engine.pos <= 0 && (!typedRanges || !typedRanges.length)){
      delete this.positions[this.currentLesson.id];
    } else {
      this.positions[this.currentLesson.id] = {
        position:this.engine.pos,
        text:this.engine.text,
        ...(typedRanges ? { typedRanges } : {})
      };
    }
    Storage.savePositions(this.positions);
  },

  /* ----- marks: keep a word or passage while you type -----
     Command-mode m starts and ends a mark. Marks are stored per lesson
     (localStorage) and drawn back onto the text next time. */
  resolveMarkRange(m, text){
    if(text.slice(m.start, m.end) === m.text) return [m.start, m.end];
    const i = text.indexOf(m.text); // the lesson was edited since: find the passage again
    return i >= 0 ? [i, i + m.text.length] : null;
  },
  displayText(){
    // what's on screen: the lesson, or — while editing — whatever the field currently holds
    return this.editing
      ? parseLessonMarkdown(this.dom.captureInput.value, this.currentLesson).text
      : (this.engine ? this.engine.text : '');
  },
  applyAnnotations(parsedEdit = null){
    // Resolve this lesson's marks and masks to character ranges. A mask made during THIS run is
    // already typed, so it only takes effect from the next run ("soon"). Masks lift while editing.
    if(this.editing && !parsedEdit) parsedEdit = this._editMarkdown;
    const text = parsedEdit ? parsedEdit.text : this.displayText();
    const lesson = this.currentLesson;
    const mine = lesson ? this.marks.filter(m => m.lessonId === lesson.id) : [];
    const resolve = (m) => {
      const r = this.resolveMarkRange(m, text);
      if(!r) return null;
      if(!parsedEdit) return { id:m.id, s:r[0], e:r[1] };
      return {
        id:m.id,
        s:sourcePositionForRendered(parsedEdit, r[0]),
        e:r[1] < parsedEdit.sourceIndices.length
          ? parsedEdit.sourceIndices[r[1] - 1] + 1
          : parsedEdit.sourceLength
      };
    };
    this.markRanges = mine.filter(m => m.kind !== 'mask').map(resolve).filter(Boolean);
    const masks = mine.filter(m => m.kind === 'mask').map(resolve).filter(Boolean);
    this.maskRanges = masks.filter(r => !this.freshMasks.has(r.id));
    this.soonRanges = masks.filter(r => this.freshMasks.has(r.id));
    this.maskSet = new Set();
    if(this.masksOn && !this.editing) this.maskRanges.forEach(r => { for(let i = r.s; i < r.e; i++) this.maskSet.add(i); });
    this.refreshOverlays();
    this.syncMediaDeck();
  },
  refreshOverlays(){
    const live = (kind) => {
      if(this.editing) return null;
      const c = this.captures[kind];
      return c ? [c.start, Math.max(c.start, this.engine.pos)] : null;
    };
    const masking = this.masksOn && !this.editing;
    const visibleMarks = this.markRanges.filter(range => {
      const mark = this.marks.find(m => m.id === range.id);
      return mark && !markHasMedia(mark);
    });
    this.textView.setMarks(visibleMarks.map(r => [r.s, r.e]), live('mark'));
    this.textView.setMasks(masking ? this.maskRanges.map(r => [r.s, r.e]) : [], this.soonRanges.map(r => [r.s, r.e]), live('mask'), this.hinted);
  },
  hintNext(stage){
    // The on-screen keyboard points at the next key — unless that character is masked (that would give the
    // answer away), or you're editing (there is no "next key" then).
    if(this.editing){ this.keyboardView.clearNext(); return; }
    const i = this.engine.pos;
    if(this.maskSet.has(i) && !this.hinted.has(i)) this.keyboardView.clearNext();
    else this.keyboardView.highlightNext(this.engine.text[i], stage);
  },
  resetRunState(){
    this.captures = { mark:null, mask:null };
    this.composing = false;
    this.hidePill('mark');
    this.hidePill('mask');
    this.freshMasks.clear();
    this.maskSlips.clear();
    this.maskMiss.clear();
    this.hinted.clear();
  },
  recordRecall(){
    // Typing from memory is scored per masked passage: clean = no wrong guess and no hint inside it.
    if(!this.masksOn || !this.maskRanges.length) return null;
    let clean = 0;
    this.maskRanges.forEach(r => {
      let slipped = false;
      for(let i = r.s; i < r.e; i++){ if(this.maskSlips.has(i)){ slipped = true; break; } }
      const m = this.marks.find(x => x.id === r.id);
      if(m){ m.attempts = (m.attempts || 0) + 1; if(!slipped) m.clean = (m.clean || 0) + 1; m.lastRecallAt = Date.now(); }
      if(!slipped) clean++;
    });
    Storage.saveMarks(this.marks);
    return { total: this.maskRanges.length, clean };
  },
  appendRecallLine(recall){
    const li = document.createElement('li');
    li.className = recall.clean === recall.total ? 'obj-met' : 'obj-missed';
    li.textContent = `From memory: ${recall.clean} of ${recall.total} masked passage${recall.total === 1 ? '' : 's'} without a slip`;
    this.dom.objectivesList.appendChild(li);
  },
  toggleCapture(kind){
    if(this.state !== 'running' && !(this.commandMode && this.state === 'paused' && this.pauseReason === 'command')) return;
    if(this.captures[kind]){ this.commitCapture(kind); return; }
    this.captures[kind] = { start: this.engine.pos };
    this.showPill(kind, this.captureText(kind));
    this.refreshOverlays();
  },
  cancelCapture(kind){
    if(!this.captures[kind]) return;
    this.captures[kind] = null;
    this.hidePill(kind);
    this.refreshOverlays();
  },
  commitCapture(kind){
    const cap = this.captures[kind];
    if(!cap) return;
    const end = this.engine.pos;
    const text = this.engine.text;
    this.cancelCapture(kind);
    let s = cap.start, e = end;
    while(s < e && /\s/.test(text[s])) s++;
    while(e > s && /\s/.test(text[e - 1])) e--;
    if(e <= s){ this.showPill(kind, kind === 'mask' ? 'Mask cancelled' : 'Mark cancelled', 1200); return; }
    this.addMark(kind, s, e);
  },
  markWordAtCaret(kind){
    if(this.state !== 'running' && !(this.commandMode && this.state === 'paused')) return;
    const text = this.engine.text, tv = this.textView;
    let i = this.engine.pos;
    if(i >= text.length || /\s/.test(text[i])) i--;  // at whitespace, use the word just completed
    if(i < 0) i = 0;
    const w = tv.wordIndexForChar[i];
    if(w === undefined || w < 0) return;
    let [s, e] = tv.wordRanges[w];
    e += 1;
    const isWordChar = (c) => /[\p{L}\p{N}]/u.test(c); // you want the word, not its comma
    while(s < e && !isWordChar(text[s])) s++;
    while(e > s && !isWordChar(text[e - 1])) e--;
    if(e <= s) return;
    this.addMark(kind, s, e, { toggle:true });
  },
  addMark(kind, s, e, opts = {}){
    const lesson = this.currentLesson;
    const label = kind === 'mask' ? 'masked' : 'marked';
    const existing = this.marks.find(m => (m.kind || 'mark') === kind && m.lessonId === lesson.id && m.start === s && m.end === e);
    if(existing){
      if(opts.toggle){ this.removeMark(existing.id); this.showPill(kind, kind === 'mask' ? 'Unmasked' : 'Unmarked', 1200); }
      else this.showPill(kind, 'Already ' + label, 1200);
      return;
    }
    const text = this.engine.text.slice(s, e);
    const rec = {
      id: uid(kind), kind, lessonId: lesson.id, lessonTitle: lesson.title, course: this.currentCourseTitle,
      text, start: s, end: e, createdAt: Date.now()
    };
    if(kind === 'mask'){ rec.attempts = 0; rec.clean = 0; this.freshMasks.add(rec.id); }
    this.marks.push(rec);
    Storage.saveMarks(this.marks);
    this.applyAnnotations();
    this.updateMarksCount();
    this.sound.playMark(kind);
    const preview = text.length > 24 ? text.slice(0, 23) + '…' : text;
    this.showPill(kind, kind === 'mask' ? `Masked “${preview}” — hidden next time` : `Marked “${preview}”`, 2000);
    this.bus.dispatchEvent(new CustomEvent('markAdded', { detail:rec }));
  },
  removeMark(id){
    const i = this.marks.findIndex(m => m.id === id);
    if(i < 0) return;
    const [m] = this.marks.splice(i, 1);
    this.freshMasks.delete(id);
    Storage.saveMarks(this.marks);
    this.applyAnnotations();
    this.hintNext();
    this.updateMarksCount();
    this.renderMarks();
    this.bus.dispatchEvent(new CustomEvent('markRemoved', { detail:m }));
  },
  importMarks(list, options = {}){
    const have = new Set(this.marks.map(m => m.id));
    let added = 0;
    list.forEach(m => {
      if(!m || typeof m.text !== 'string' || !m.text || !m.lessonId) return;
      const kind = m.kind === 'mask' ? 'mask' : 'mark';
      const existing = m.id ? this.marks.find(mark => mark.id === m.id) : null;
      if(existing){
        if(options.updateExisting){
          const start = Number(m.start) || 0;
          Object.assign(existing, {
            kind,
            lessonId:String(m.lessonId),
            lessonTitle:String(m.lessonTitle || ''),
            course:String(m.course || ''),
            text:m.text,
            start,
            end:Number(m.end) || start + m.text.length
          });
          const media = normalizeMediaList(m.media, m.text);
          if(media.length) existing.media = media;
          else delete existing.media;
        }
        return;
      }
      if(m.id && have.has(m.id)) return;
      const id = m.id || uid(kind);
      have.add(id);
      const start = Number(m.start) || 0;
      const rec = {
        id, kind, lessonId:String(m.lessonId), lessonTitle:String(m.lessonTitle || ''), course:String(m.course || ''),
        text:m.text, start, end:Number(m.end) || start + m.text.length, createdAt:Number(m.createdAt) || Date.now()
      };
      if(kind === 'mask'){
        rec.attempts = Number(m.attempts) || 0;
        rec.clean = Number(m.clean) || 0;
        if(options.fresh !== false) this.freshMasks.add(id);
      }
      const media = normalizeMediaList(m.media, m.text);
      if(media.length) rec.media = media;
      this.marks.push(rec);
      added++;
    });
    Storage.saveMarks(this.marks);
    this.applyAnnotations();
    this.updateMarksCount();
    return added;
  },
  /* ----- capture pills: one per shortcut family, so both can be on screen together ----- */
  pillFor(kind){ return kind === 'edit' ? this.dom.editPill : kind === 'mask' ? this.dom.maskPill : this.dom.markPill; },
  captureText(kind){ return kind === 'edit' ? 'EDIT mode · Esc to save · Command mode follows' : kind === 'mask' ? 'Masking — use Command mode M' : 'Marking — use Command mode m'; },
  isOpen(kind){ return kind === 'edit' ? this.editing : !!this.captures[kind]; },
  showPill(kind, text, ms){
    const p = this.pillFor(kind);
    p.textContent = text;
    p.classList.add('show');
    clearTimeout(this.pillTimers[kind]);
    if(ms) this.pillTimers[kind] = setTimeout(() => {
      // A flash ("Marked …") must not clobber an open span's indicator: fall back to it if one is still open.
      if(this.isOpen(kind)) p.textContent = this.captureText(kind);
      else p.classList.remove('show');
    }, ms);
  },
  hidePill(kind){
    clearTimeout(this.pillTimers[kind]);
    this.pillFor(kind).classList.remove('show');
  },
  updateMarksCount(){
    const c = this.dom.marksCount;
    c.textContent = String(this.marks.length);
    c.classList.toggle('empty', !this.marks.length);
  },
  /* ----- floating media deck (PiP for marked passages) -----
     Media live on marks, not on the lesson, so they travel with the mark through
     export/import and follow it when the lesson text is edited. Video cues can
     be range-bound, play once and hold, loop, or form an activity-bound playlist. */
  updateFiguresToggleBtn(){
    const b = this.dom.figuresToggleBtn;
    if(!b) return;
    b.textContent = `Media deck: ${this.figuresOn ? 'on' : 'off'}`;
    b.setAttribute('aria-pressed', String(this.figuresOn));
  },
  toggleFigures(){
    this.figuresOn = !this.figuresOn;
    this.savePref('figuresOn', this.figuresOn);
    this.updateFiguresToggleBtn();
    this.syncMediaDeck();
  },
  mediaDeckCanShow(){
    return this.figuresOn && this.currentLesson && this.engine && !this.editing &&
      (this.state === 'ready' || this.state === 'running' || this.state === 'paused');
  },
  mediaDeckCanPlay(){
    return this.state === 'running' || (this.commandMode && this.readingStartedAt !== null);
  },
  mediaPlaybackRate(stats = null){
    const currentStats = stats || (this.engine ? this.engine.getStats() : null);
    const wpm = currentStats && Number.isFinite(currentStats.wpm) ? Math.max(0, currentStats.wpm) : 0;
    const targetWpm = Math.max(1, Number(this.currentLesson && this.currentLesson.targetWPM) || 30);
    return clamp(1 + 0.05 * (wpm / targetWpm - 1), 0.95, 1.05);
  },
  syncMediaPlaybackRate(stats = null){
    const video = this.dom.mediaDeckVideo;
    const slide = this.mediaDeckSlides[this.mediaDeckIndex];
    if(!video || !slide || slide.type !== 'video') return;
    video.playbackRate = slide.playback === 'playlist' ? this.mediaPlaybackRate(stats) : 1;
  },
  syncMediaDeck(restartVideo = false){
    const d = this.dom;
    if(!d.mediaDeck) return;
    const slides = [];
    const seen = new Set();
    let activeMark = null;
    const addMarkSlides = (mark) => {
      const mediaItems = mark.media.slice().sort((a, b) => Number(b.type === 'video') - Number(a.type === 'video'));
      mediaItems.forEach(media => {
        if(!media || !media.src || seen.has(media.id)) return;
        seen.add(media.id);
        slides.push({
          id:String(media.id || media.src), type:media.type === 'video' ? 'video' : 'image', src:media.src,
          alt:media.alt || '', caption:media.caption || '',
          playback:media.type === 'video' && ['once', 'loop', 'playlist'].includes(media.playback) ? media.playback : 'range',
          markId:mark.id, markText:mark.text || ''
        });
      });
    };
    if(this.mediaDeckCanShow()){
      const pos = this.engine.pos;
      this.markRanges.forEach(range => {
        // Inclusive end: range-bound media stays up through the last character.
        if(pos < range.s || pos > range.e) return;
        const mark = this.marks.find(m => m.id === range.id);
        if(!mark || (mark.kind || 'mark') === 'mask' || !Array.isArray(mark.media)) return;
        activeMark = mark;
        addMarkSlides(mark);
      });
      if(activeMark){
        const holdsUntilNextCue = activeMark.media.some(media => media && media.type === 'video' && ['once', 'loop', 'playlist'].includes(media.playback));
        this.mediaDeckHeldMarkId = holdsUntilNextCue ? activeMark.id : null;
      }else if(this.mediaDeckHeldMarkId){
        const heldMark = this.marks.find(mark => mark.id === this.mediaDeckHeldMarkId);
        if(heldMark && Array.isArray(heldMark.media) && heldMark.media.some(media => media && media.type === 'video' && ['once', 'loop', 'playlist'].includes(media.playback))){
          addMarkSlides(heldMark);
        }else{
          this.mediaDeckHeldMarkId = null;
        }
      }
    }
    if(!slides.length){ this.hideMediaDeck(); return; }
    const key = slides.map(s => `${s.id}\u0000${s.type}\u0000${s.src}\u0000${s.caption}\u0000${s.alt}\u0000${s.playback || ''}`).join('\u0001');
    const changed = key !== this.mediaDeckKey;
    this.mediaDeckSlides = slides;
    this.mediaDeckKey = key;
    if(changed) this.mediaDeckIndex = 0;
    if(this.mediaDeckIndex >= slides.length) this.mediaDeckIndex = 0;
    // Render the media before snapshotting the new state so the incoming
    // card is not blank during the transition.
    if(changed) this.renderMediaDeck();
    this.showMediaDeck();
    if(this.mediaDeckCanPlay() && (changed || restartVideo)) this.playMediaVideoFromStart();
    else if(!this.mediaDeckCanPlay()) this.pauseMediaVideo();
  },
  figureTransition(update){
    // A slow view transition morphs the stage between the main area and the
    // PiP while the figure card fades in. Browsers without the API get a short
    // fade-out/swap/fade-in instead; reduced-motion users get an instant swap.
    if(prefersReducedMotion()){
      update();
      return;
    }
    if(this.figureTransitioning){
      update();
      return;
    }
    const wrap = this.dom.stageWrap;
    if(typeof document.startViewTransition !== 'function'){
      this.figureTransitioning = true;
      wrap.classList.add('figure-swapping');
      setTimeout(() => {
        update();
        requestAnimationFrame(() => requestAnimationFrame(() => {
          wrap.classList.remove('figure-swapping');
          this.figureTransitioning = false;
          this.syncMediaDeck();
        }));
      }, 260);
      return;
    }
    this.figureTransitioning = true;
    let transition;
    try{
      transition = document.startViewTransition(update);
    }catch(e){
      this.figureTransitioning = false;
      update();
      return;
    }
    const settle = () => {
      this.figureTransitioning = false;
      // The caret may have moved while the snapshot was playing.
      this.syncMediaDeck();
    };
    transition.finished.then(settle, settle);
  },
  enterFigureFocus(){
    if(this.figureFocusActive) return;
    const d = this.dom;
    if(!d.stagePip || !d.stagePipBody || !d.stage || !d.typingDock) return;
    // Interchange: the typing stage becomes the PiP thumbnail; the figure card
    // takes its slot while session stats remain in the top bar.
    d.stagePipBody.appendChild(d.stage);
    d.stageWrap.insertBefore(d.mediaDeck, d.typingDock);
    d.stageWrap.classList.add('figure-focus');
    d.mediaDeck.classList.add('is-main');
    d.stagePip.hidden = false;
    this.figureFocusActive = true;
    if(this.textView && this.engine) this.textView.moveCaret(this.engine.pos);
  },
  exitFigureFocus(){
    if(!this.figureFocusActive) return;
    const d = this.dom;
    d.stagePip.hidden = true;
    if(d.stage && d.typingDock) d.stageWrap.insertBefore(d.stage, d.typingDock);
    if(this.mediaDeckHome && this.mediaDeckHome.parent){
      const next = this.mediaDeckHome.nextSibling;
      if(next && next.parentNode === this.mediaDeckHome.parent) this.mediaDeckHome.parent.insertBefore(d.mediaDeck, next);
      else this.mediaDeckHome.parent.appendChild(d.mediaDeck);
    }
    d.mediaDeck.classList.remove('is-main');
    d.stageWrap.classList.remove('figure-focus');
    this.figureFocusActive = false;
    if(this.textView && this.engine) this.textView.moveCaret(this.engine.pos);
  },
  showMediaDeck(){
    const d = this.dom;
    if(!d.mediaDeck) return;
    clearTimeout(this.mediaDeckHideTimer);
    this.mediaDeckHideTimer = null;
    const entering = !this.figureFocusActive;
    const reveal = () => {
      this.enterFigureFocus();
      d.mediaDeck.hidden = false;
      d.mediaDeck.classList.add('show');
    };
    if(entering) this.figureTransition(reveal);
    else reveal();
  },
  hideMediaDeck(){
    const d = this.dom;
    if(!d.mediaDeck) return;
    this.pauseMediaVideo(true);
    const wasFocused = this.figureFocusActive;
    this.mediaDeckSlides = [];
    this.mediaDeckIndex = 0;
    this.mediaDeckKey = '';
    this.mediaDeckHeldMarkId = null;
    clearTimeout(this.mediaDeckHideTimer);
    this.mediaDeckHideTimer = null;
    const conceal = () => {
      this.exitFigureFocus();
      d.mediaDeck.classList.remove('show');
      d.mediaDeck.hidden = true;
    };
    if(wasFocused) this.figureTransition(conceal);
    else conceal();
  },
  renderMediaDeck(){
    const d = this.dom, slides = this.mediaDeckSlides;
    const slide = slides[this.mediaDeckIndex];
    if(!slide) return;
    d.mediaDeckCount.textContent = `${this.mediaDeckIndex + 1} / ${slides.length}`;
    const many = slides.length > 1;
    d.mediaDeckPrev.hidden = !many;
    d.mediaDeckNext.hidden = !many;
    const isVideo = slide.type === 'video';
    d.mediaDeck.dataset.mediaType = isVideo ? 'video' : 'image';
    d.mediaDeckFallback.hidden = true;
    if(isVideo){
      this.pauseMediaVideo(true);
      d.mediaDeckImage.hidden = true;
      d.mediaDeckImage.removeAttribute('src');
      d.mediaDeckVideo.hidden = false;
      d.mediaDeckVideo.controls = true;
      d.mediaDeckVideo.playsInline = true;
      d.mediaDeckVideo.muted = false;
      d.mediaDeckVideo.loop = slide.playback === 'loop';
      this.syncMediaPlaybackRate();
      if(d.mediaDeckVideo.getAttribute('src') !== slide.src){
        d.mediaDeckVideo.src = slide.src;
        d.mediaDeckVideo.load();
      }
      try{ d.mediaDeckVideo.currentTime = 0; }catch(e){ /* metadata may not be ready */ }
    }else{
      this.pauseMediaVideo(true);
      d.mediaDeckVideo.hidden = true;
      d.mediaDeckVideo.removeAttribute('src');
      d.mediaDeckVideo.load();
      d.mediaDeckImage.hidden = false;
      if(d.mediaDeckImage.getAttribute('src') !== slide.src){
        d.mediaDeckImage.src = slide.src;
        if(!prefersReducedMotion()){
          d.mediaDeckImage.animate(
            [{ opacity:0, transform:'scale(.985)' }, { opacity:1, transform:'none' }],
            { duration:200, easing:'ease-out' }
          );
        }
      }
    }
    d.mediaDeckImage.alt = slide.alt || slide.caption || 'Figure for the marked passage';
    d.mediaDeckCaption.textContent = slide.caption || '';
    d.mediaDeckCaption.hidden = !slide.caption;
    d.mediaDeck.title = slide.caption || slide.markText || (isVideo ? 'Video' : 'Figure');
  },
  pauseMediaVideo(reset = false){
    const video = this.dom.mediaDeckVideo;
    if(!video) return;
    video.pause();
    if(reset){
      try{ video.currentTime = 0; }catch(e){ /* metadata may not be ready */ }
    }
  },
  playMediaVideoFromStart(){
    const d = this.dom;
    const slide = this.mediaDeckSlides[this.mediaDeckIndex];
    const video = d.mediaDeckVideo;
    if(!this.mediaDeckCanPlay() || !slide || slide.type !== 'video' || !video || video.hidden) return;
    try{ video.currentTime = 0; }catch(e){ /* metadata may not be ready */ }
    this.resumeMediaVideo();
  },
  resumeMediaVideo(){
    const d = this.dom;
    const slide = this.mediaDeckSlides[this.mediaDeckIndex];
    const video = d.mediaDeckVideo;
    if(!this.mediaDeckCanPlay() || !slide || slide.type !== 'video' || !video || video.hidden) return;
    const playback = video.play();
    if(playback && typeof playback.catch === 'function') playback.catch(() => {});
  },
  stepMediaSlide(delta){
    const count = this.mediaDeckSlides.length;
    if(count < 2) return;
    this.mediaDeckIndex = (this.mediaDeckIndex + delta + count) % count;
    this.renderMediaDeck();
    if(this.mediaDeckCanPlay()) this.playMediaVideoFromStart();
  },
  toggleMediaDeckCollapsed(){
    this.mediaDeckCollapsed = !this.mediaDeckCollapsed;
    this.savePref('mediaDeckCollapsed', this.mediaDeckCollapsed);
    this.applyMediaDeckCollapsed();
  },
  applyMediaDeckCollapsed(){
    const d = this.dom;
    if(!d.mediaDeck) return;
    d.mediaDeck.classList.toggle('is-collapsed', this.mediaDeckCollapsed);
    d.mediaDeckCollapse.setAttribute('aria-expanded', String(!this.mediaDeckCollapsed));
    d.mediaDeckCollapse.setAttribute('aria-label', this.mediaDeckCollapsed ? 'Expand media deck' : 'Collapse media deck');
    d.mediaDeckCollapse.title = this.mediaDeckCollapsed ? 'Expand media deck' : 'Collapse media deck';
  },

  /* ----- attach media to a mark ----- */
  mediaMark(){ return this.marks.find(m => m.id === this.mediaMarkId) || null; },
  updateMediaFormType(){
    const d = this.dom;
    const isVideo = d.mediaType.value === 'video';
    d.mediaUrlLabel.textContent = isVideo ? 'Direct video URL or relative file path' : 'Image URL or data URL';
    d.mediaUrl.placeholder = isVideo ? 'https://…/clip.mp4 or videos/clip.webm' : 'https://… or figures/plate-01.png';
    d.mediaFileField.hidden = isVideo;
    d.mediaHint.textContent = isVideo
      ? 'Use a direct video file URL/path (MP4 or WebM), not a YouTube/Vimeo page. Video audio is enabled; browser autoplay policies may require a user gesture. Set playback to once or loop in mark data to keep it through the next video cue.'
      : 'Images appear in the floating media deck while the caret is inside this marked passage.';
    if(isVideo && this.mediaPendingSrc){
      this.mediaPendingSrc = '';
      d.mediaFile.value = '';
    }
  },
  openMediaEditor(markId){
    const mark = this.marks.find(m => m.id === markId);
    if(!mark) return;
    this.mediaMarkId = markId;
    this.mediaPendingSrc = '';
    this.mediaReturnToMarks = this.dom.marksScrim.classList.contains('open');
    this.closeMarks();
    this.dom.mediaForm.reset();
    this.dom.mediaFile.value = '';
    this.updateMediaFormType();
    this.renderMediaEditor();
    this.dom.mediaScrim.classList.add('open');
    setTimeout(() => { if(this.dom.mediaScrim.classList.contains('open')) this.dom.mediaUrl.focus(); }, 50);
  },
  closeMediaEditor(){
    if(!this.dom.mediaScrim.classList.contains('open')) return;
    this.dom.mediaScrim.classList.remove('open');
    this.mediaMarkId = null;
    this.mediaPendingSrc = '';
    this.dom.mediaForm.reset();
    this.dom.mediaFile.value = '';
    this.updateMediaFormType();
    if(this.mediaReturnToMarks){
      this.mediaReturnToMarks = false;
      this.openMarks();
    } else {
      this.syncMediaDeck();
    }
  },
  renderMediaEditor(){
    const d = this.dom, mark = this.mediaMark();
    if(!mark){ this.closeMediaEditor(); return; }
    d.mediaMarkText.textContent = mark.text;
    d.mediaMarkText.title = mark.text;
    const list = d.mediaList;
    list.innerHTML = '';
    const media = Array.isArray(mark.media) ? mark.media : [];
    if(!media.length){
      const empty = document.createElement('p');
      empty.className = 'media-empty';
      empty.textContent = 'No media attached to this mark yet. Add an image or a direct video file URL below.';
      list.appendChild(empty);
      return;
    }
    media.forEach(item => {
      const row = document.createElement('div');
      row.className = 'media-edit-item';
      row.dataset.mediaId = item.id;
      let preview;
      if(item.type === 'video'){
        preview = document.createElement('span');
        preview.className = 'media-edit-video';
        preview.textContent = 'Video';
      }else{
        preview = document.createElement('img');
        preview.src = item.src;
        preview.alt = item.alt || '';
        preview.loading = 'lazy';
      }
      const fields = document.createElement('div');
      fields.className = 'media-edit-fields';
      const caption = document.createElement('input');
      caption.type = 'text';
      caption.maxLength = 240;
      caption.placeholder = 'Caption';
      caption.dataset.field = 'caption';
      caption.value = item.caption || '';
      const alt = document.createElement('input');
      alt.type = 'text';
      alt.maxLength = 240;
      alt.placeholder = 'Alt text';
      alt.dataset.field = 'alt';
      alt.value = item.alt || '';
      fields.append(caption, alt);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'media-edit-remove';
      remove.dataset.mediaRemove = item.id;
      remove.textContent = 'Remove';
      row.append(preview, fields, remove);
      list.appendChild(row);
    });
  },
  saveMediaChanges(){
    Storage.saveMarks(this.marks);
    this.applyAnnotations(); // re-paint: adding/removing media changes whether the mark is underlined
    this.renderMarks();
  },
  submitMediaForm(e){
    e.preventDefault();
    const mark = this.mediaMark();
    if(!mark) return;
    const type = this.dom.mediaType.value === 'video' ? 'video' : 'image';
    const src = this.mediaPendingSrc || normalizeMediaSrc(this.dom.mediaUrl.value, type);
    if(!src){
      this.dom.mediaHint.textContent = type === 'video'
        ? 'Paste a direct video file URL or relative path first.'
        : 'Paste an image URL or choose an image file first.';
      this.dom.mediaUrl.focus();
      return;
    }
    const caption = this.dom.mediaCaption.value.trim().slice(0, 240);
    const alt = (this.dom.mediaAlt.value.trim() || caption || mark.text || (type === 'video' ? 'Video' : 'Figure')).slice(0, 240);
    if(!Array.isArray(mark.media)) mark.media = [];
    mark.media.push({ id:uid(type === 'video' ? 'vid' : 'fig'), type, src, alt, caption });
    this.mediaPendingSrc = '';
    this.dom.mediaForm.reset();
    this.dom.mediaFile.value = '';
    this.updateMediaFormType();
    this.dom.mediaHint.textContent = `${type === 'video' ? 'Video' : 'Image'} added. It will appear while you type this marked passage.`;
    this.renderMediaEditor();
    this.saveMediaChanges();
  },
  toggleMasks(){
    this.masksOn = !this.masksOn;
    this.savePref('masksOn', this.masksOn);
    this.updateMaskToggleBtn();
    this.applyAnnotations();
    this.hintNext();
  },
  updateMaskToggleBtn(){
    const b = this.dom.maskToggleBtn;
    b.textContent = `Hide masked passages: ${this.masksOn ? 'on' : 'off'}`;
    b.setAttribute('aria-pressed', String(this.masksOn));
  },

  /* ----- the digest: everything you've marked, in one place ----- */
  openMarks(){
    this.closeDrawer();
    this.renderMarks();
    this.dom.marksScrim.classList.add('open');
  },
  closeMarks(){ this.dom.marksScrim.classList.remove('open'); },
  renderMarks(){
    const d = this.dom, ul = d.marksList;
    ul.innerHTML = '';
    const empty = !this.marks.length;
    d.marksCopyBtn.disabled = empty;
    d.marksExportBtn.disabled = empty;
    d.marksPracticeBtn.disabled = !this.marks.some(m => m.kind !== 'mask' && !markHasMedia(m));
    if(empty){
      const li = document.createElement('li');
      li.className = 'marks-empty';
      li.textContent = 'Nothing here yet. In Command mode, m marks a passage to keep and M masks one for memory practice.';
      ul.appendChild(li);
      return;
    }
    this.marks.slice().reverse().forEach(m => {
      const kind = m.kind === 'mask' ? 'mask' : 'mark';
      const li = document.createElement('li');
      li.className = 'mark-item';
      li.dataset.id = m.id;
      li.dataset.kind = kind;
      const q = document.createElement('p');
      q.className = 'mark-text';
      q.textContent = m.text; // textContent, never innerHTML: marks are text from lessons you may have pasted
      const meta = document.createElement('p');
      meta.className = 'mark-meta';
      const chip = document.createElement('span');
      chip.className = 'kind-chip ' + kind;
      chip.textContent = kind;
      const media = Array.isArray(m.media) ? m.media : [];
      let info = `${m.lessonTitle || 'Lesson'} · ${new Date(m.createdAt).toLocaleDateString()}`;
      if(kind === 'mask' && m.attempts) info += ` · recalled cleanly ${m.clean || 0} of ${m.attempts}`;
      meta.append(chip);
      if(kind !== 'mask' && media.length){
        const mediaChip = document.createElement('span');
        mediaChip.className = 'kind-chip figure';
        mediaChip.textContent = 'media';
        meta.appendChild(mediaChip);
      }
      meta.appendChild(document.createTextNode(info));
      const actions = document.createElement('div');
      actions.className = 'mark-actions';
      const actionDefs = [['copy', 'Copy']];
      if(kind !== 'mask') actionDefs.push(['media', media.length ? `Media (${media.length})` : 'Add media']);
      actionDefs.push(['del', 'Remove']);
      actionDefs.forEach(([act, label]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'text-btn';
        b.dataset.act = act;
        b.textContent = label;
        actions.appendChild(b);
      });
      li.append(q, meta);
      if(kind !== 'mask' && media.length){
        const strip = document.createElement('div');
        strip.className = 'mark-media-strip';
        media.slice(0, 3).forEach(item => {
          if(item.type === 'video'){
            const video = document.createElement('span');
            video.className = 'mark-media-video';
            video.textContent = 'Video';
            video.title = item.caption || item.alt || 'Video';
            strip.appendChild(video);
          }else{
            const img = document.createElement('img');
            img.src = item.src;
            img.alt = item.alt || '';
            img.title = item.caption || item.alt || 'Figure';
            img.loading = 'lazy';
            strip.appendChild(img);
          }
        });
        if(media.length > 3){
          const more = document.createElement('span');
          more.className = 'mark-media-more';
          more.textContent = `+${media.length - 3}`;
          strip.appendChild(more);
        }
        li.appendChild(strip);
      }
      li.appendChild(actions);
      ul.appendChild(li);
    });
  },
  async copyText(text){
    try{ await navigator.clipboard.writeText(text); return true; }catch(e){ /* fall through to the legacy path */ }
    try{
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    }catch(e){ return false; }
  },
  async copyLessonText(){
    if(!this.currentLesson) return;
    if(this.editing){
      this.endInlineEdit(true);
      if(this.editing) return;
    }
    const copied = await this.copyText(this.lessonSource);
    const label = this.dom.copyLessonTextBtn.querySelector('span');
    label.textContent = copied ? 'Copied' : 'Copy failed';
    clearTimeout(this.copyLessonTextTimer);
    this.copyLessonTextTimer = setTimeout(() => { label.textContent = 'Copy lesson'; }, 1400);
  },
  practiceMarks(){
    // Media anchors are for the deck, not the reinforcement digest.
    const src = this.marks.filter(m => m.kind !== 'mask' && !markHasMedia(m));
    if(!src.length) return;
    let text = collapseWhitespace(src.map(m => m.text).join(' '));
    if(text.length > 1500) text = text.slice(0, 1500).replace(/\s+\S*$/, '');
    const id = 'custom-marks-digest';
    let lesson = this.customLessons.find(l => l.id === id);
    if(lesson){ lesson.text = text; }
    else {
      lesson = { id, title:'My marked passages', course:'My Marks', text, targetWPM:30, targetAccuracy:95, custom:true };
      this.customLessons.push(lesson);
    }
    Storage.saveLessons(this.customLessons);
    this.closeMarks();
    this.renderSidebar();
    this.loadLesson(lesson, lesson.course, { ready:true });
  },

  /* ----- template edit mode (Command mode: i): the text itself becomes editable, right where it is -----
     The hidden typing field stays focused the whole time — it just holds the lesson text
     instead of what you've typed — and the visible spans mirror its value and selection, so
     the font, wrapping, colours and caret are the very ones you were typing in; nothing swaps
     out. The clock pauses without a veil. Esc commits inline edits and returns to
     the prior mode. Typing resumes at the
     same character (or, if you changed something inside what you'd already typed, at the first
     changed character). */
  canEdit(){
    const d = this.dom, s = this.state;
    if(!this.engine || s === 'finished' || (s === 'paused' && this.pauseReason !== 'command')) return false;
    return !(d.modalScrim.classList.contains('open') || d.actionModalScrim.classList.contains('open') || d.marksScrim.classList.contains('open') ||
      d.importConflictScrim.classList.contains('open') || d.mediaScrim.classList.contains('open') ||
      d.completeOverlay.classList.contains('open'));
  },
  toggleInlineEdit(){
    if(this.editing) this.endInlineEdit(true);
    else if(this.canEdit()) this.beginInlineEdit();
  },
  beginInlineEdit(){
    const d = this.dom, eng = this.engine;
    this.editStart = {
      text: eng.text, sourceText:this.lessonSource, pos: eng.pos, typed: d.captureInput.value,
      wasState: this.state,
      wasPauseReason: this.pauseReason,
      wasCommandMode: this.commandMode || (this.state === 'paused' && this.pauseReason === 'command'),
      ...this.textView.snapshot(eng.pos)
    };
    this.editing = true;
    if(this.state === 'running'){ // the clock stops while you edit — but there's no veil: the text stays exactly where it is
      eng.pause();
      this.state = 'paused';
      this.pauseReason = 'edit';
      this.stopTicker();
      this.updateStats();
    }
    this.composing = false;
    this.textView.setComposing(null, false);
    const sourcePosition = sourcePositionForRendered(this.lessonMarkdown, eng.pos);
    d.captureInput.value = this.lessonSource;
    d.captureInput.setSelectionRange(sourcePosition, sourcePosition);
    this._editShown = this.lessonSource;
    this._editMarkdown = this.lessonMarkdown;
    this._editKeep = eng.pos;
    this._vx = null;
    this._lines = null;
    this.textView.build(this.lessonSource, true);
    this.textView.restore(this.editStart, eng.pos, this.lessonMarkdown.sourceIndices);
    this.applyAnnotations();                               // masks lift while editing, so you can see what you're changing
    this.hintNext();
    this.updateOverlay();
    this.showPill('edit', this.captureText('edit'));
    this.focusInput();
    this.renderEdit();
    this.bus.dispatchEvent(new CustomEvent('editStart'));
  },
  endInlineEdit(accept){
    if(!this.editing) return;
    const d = this.dom, eng = this.engine, tv = this.textView, es = this.editStart;
    const newSource = normalizeLessonText(d.captureInput.value);
    const parsed = parseLessonMarkdown(newSource, this.currentLesson);
    if(accept && !parsed.text){ this.showPill('edit', "The lesson text can't be empty", 1800); return; }
    const changed = accept && newSource !== es.sourceText;
    this.editing = false;
    this.composing = false;
    this.hidePill('edit');
    let pos = es.pos;
    if(changed){
      if(this._editShown !== newSource){
        this.remapCapturesForTextChange(this._editMarkdown.text, parsed.text);
        this.remapPendingDeletions(this._editMarkdown.text, parsed.text);
      }
      pos = Math.min(es.pos, commonPrefix(es.text, parsed.text)); // changed something you'd already typed: resume at the first changed character
      this.recordTemplateUndo(es.text, es.pos, { sourceText:es.sourceText });
      this.persistEdit(parsed.text, { sourceText:newSource, remapPending:false });
      eng.replaceText(parsed.text, pos);
    }
    tv.build(eng.text, true, this.lessonMarkdown.formats);
    tv.restore(es, pos);
    this.renderPendingDeletions();
    tv.setSelection(0, 0);
    const typed = es.typed.slice(0, pos);                   // the typing field goes back to exactly what was typed
    d.captureInput.value = typed;
    d.captureInput.setSelectionRange(typed.length, typed.length);
    this.shadowValue = typed;
    this._lines = null;
    this.editStart = null;
    this._editKeep = null;
    this.applyAnnotations();
    tv.moveCaret(pos);
    this.updateProgress();
    this.hintNext();
    if(es.wasCommandMode && es.wasState === 'paused'){
      this.commandMode = true;
      this.state = 'paused';
      this.pauseReason = 'command';
      this.showPill('edit', 'COMMAND mode · t for typing mode · i to edit');
    } else if(es.wasState === 'running'){
      eng.resume();
      this.commandMode = es.wasCommandMode;
      this.state = 'running';
      this.pauseReason = es.wasPauseReason;
      this.lastKeyAt = performance.now();
      this.startTicker();
    } else {
      this.commandMode = es.wasCommandMode;
      this.state = es.wasState;
      this.pauseReason = es.wasPauseReason;
      if(this.commandMode) this.showPill('edit', 'COMMAND mode · t for typing mode · i to edit');
    }
    this.updateOverlay();
    this.updateTypingPosition();
    this.focusInput();
    if(changed){
      this.bus.dispatchEvent(new CustomEvent('lessonEdited', { detail:{ lessonId:this.currentLesson.id } }));
    }
  },
  persistEdit(text, options = {}){
    if(options.remapPending !== false && this.engine) this.remapPendingDeletions(this.engine.text, text);
    const sourceText = normalizeLessonText(options.sourceText === undefined ? text : options.sourceText);
    const lesson = this.currentLesson;
    this.lessonSource = sourceText;
    this.lessonMarkdown = parseLessonMarkdown(sourceText, lesson);
    this.trackSessionLessonChange(lesson.id);
    if(lesson.custom){
      lesson.text = sourceText;
      Storage.saveLessons(this.customLessons);
    } else {
      // Built-in / static-pack lessons are code- or git-managed, so the edit is an override keyed by
      // lesson id: best scores and marks stay attached, and the original is one click away.
      const original = lesson.edited ? lesson.originalText : lesson.text;
      const existing = this.overrides[lesson.id];
      // Keep title/course metadata across a restore, but never let an old `text` ride along:
      // otherwise undoing an edit would re-save the text it was supposed to remove.
      const metadata = existing && typeof existing === 'object' && !Array.isArray(existing)
        ? Object.fromEntries(Object.entries(existing).filter(([key]) => key !== 'text'))
        : {};
      if(sourceText === original){
        if(Object.keys(metadata).length) this.overrides[lesson.id] = metadata;
        else delete this.overrides[lesson.id];
      } else {
        this.overrides[lesson.id] = { ...metadata, text:sourceText };
      }
      Storage.saveOverrides(this.overrides);
      const found = this.findLesson(lesson.id);
      if(found) this.currentLesson = found.lesson;
    }
    this.relocateMarks(text);
    this.renderSidebar();
  },
  relocateMarks(text){
    let touched = false;
    this.marks.forEach(m => {
      if(m.lessonId !== this.currentLesson.id) return;
      const r = this.resolveMarkRange(m, text);
      if(r && (r[0] !== m.start || r[1] !== m.end)){ m.start = r[0]; m.end = r[1]; touched = true; }
    });
    if(touched) Storage.saveMarks(this.marks);
  },
  importOverrides(obj){
    // edits to built-in / static-pack lessons, from an export file: only known,
    // non-empty fields are accepted (text and metadata, plus target goals).
    let n = 0;
    if(obj && typeof obj === 'object' && !Array.isArray(obj)){
      Object.entries(obj).forEach(([id, v]) => {
        if(typeof v === 'string' && v.trim()){ this.overrides[id] = normalizeLessonText(v); n++; }
        else if(v && typeof v === 'object' && !Array.isArray(v)){
          const next = {};
          if(typeof v.text === 'string' && v.text.trim()) next.text = normalizeLessonText(v.text);
          if(typeof v.title === 'string' && v.title.trim()) next.title = v.title.trim();
          if(typeof v.course === 'string' && v.course.trim()) next.course = v.course.trim();
          const order = optionalOrder(v.order);
          if(order !== null) next.order = order;
          const courseOrder = optionalOrder(v.courseOrder);
          if(courseOrder !== null) next.courseOrder = courseOrder;
          if(normalizeCourseId(v.courseId)) next.courseId = normalizeCourseId(v.courseId);
          const wpm = optionalInt(v.targetWPM, 5, 200);
          const acc = optionalInt(v.targetAccuracy, 50, 100);
          if(wpm !== null) next.targetWPM = wpm;
          if(acc !== null) next.targetAccuracy = acc;
          if(Object.keys(next).length){
            this.overrides[id] = next;
            this.trackSessionLessonChange(id);
            n++;
          }
        }
      });
    }
    Storage.saveOverrides(this.overrides);
    this.renderSidebar();
    return n;
  },
  importLessonIdAliases(obj, reservedIds = []){
    if(!obj || typeof obj !== 'object' || Array.isArray(obj)) return 0;
    const reserved = new Set(reservedIds);
    let imported = 0;
    for(const [sourceId, nextId] of Object.entries(obj)){
      if(typeof sourceId !== 'string' || !sourceId || typeof nextId !== 'string' || !nextId.trim()) continue;
      const entry = this.getCanonicalLessons().find(item => item.kind !== 'custom' && item.sourceId === sourceId);
      if(!entry || entry.lesson.id === nextId.trim()) continue;
      if(reserved.has(nextId.trim())) continue;
      if(this.lessonIdInUse(nextId.trim(), entry.lesson.id)) continue;
      if(this.changeLessonId(entry.lesson.id, nextId.trim())) imported++;
    }
    return imported;
  },
  async restoreLesson(id){
    if(this.overrides[id] === undefined) return;
    const found = this.findLesson(id);
    if(!await this.showActionModal({ title:'Restore original?', message:`Restore the original text of "${found ? found.lesson.title : 'this lesson'}"?`, input:false, confirm:'Restore' })) return;
    delete this.overrides[id];
    Storage.saveOverrides(this.overrides);
    this.renderSidebar();
    if(this.currentLesson && this.currentLesson.id === id){
      const f = this.findLesson(id);
      if(f) this.loadLesson(f.lesson, f.courseTitle);
    }
  },
  renderEdit(){
    // Mirror the hidden field (text, caret, selection) onto the visible spans.
    if(!this.editing) return;
    const ta = this.dom.captureInput;
    const val = ta.value;
    if(val !== this._editShown) this.rebuildForEdit(val);
    const s = ta.selectionStart, e = ta.selectionEnd;
    this.textView.moveCaret(ta.selectionDirection === 'backward' ? s : e);
    this.textView.setSelection(s, e);
  },
  rebuildForEdit(val){
    const es = this.editStart, tv = this.textView;
    const previousMarkdown = this._editMarkdown;
    const nextMarkdown = parseLessonMarkdown(val, this.currentLesson);
    this.remapCapturesForTextChange(previousMarkdown.text, nextMarkdown.text);
    this.remapPendingDeletions(previousMarkdown.text, nextMarkdown.text);
    // The typed prefix keeps its green / red only up to the first character that differs from where
    // the edit began — so undoing the change brings every colour back.
    const keep = Math.min(es.pos, commonPrefix(es.text, nextMarkdown.text));
    const plainText = previousMarkdown.formats.length === 0 && nextMarkdown.formats.length === 0;
    if(plainText && this._editShown.length === val.length && keep === this._editKeep){
      const prefix = commonPrefix(this._editShown, val);
      const suffix = commonSuffix(this._editShown, val);
      const oldEnd = this._editShown.length - suffix;
      const newEnd = val.length - suffix;
      let stableLayout = true;
      for(let i = prefix; i < oldEnd; i++){
        if(/\s/.test(this._editShown[i]) || /\s/.test(val[i])){ stableLayout = false; break; }
      }
      if(stableLayout){
        for(let i = prefix; i < newEnd; i++) tv.charEls[i].textContent = val[i];
        this._editMarkdown = nextMarkdown;
        this._editShown = val;
        this._lines = null;
        this.renderPendingDeletions();
        this.applyAnnotations(nextMarkdown);
        return;
      }
    }
    this._editMarkdown = nextMarkdown;
    this._editShown = val;
    tv.build(val, true);
    tv.restore(es, keep, this._editMarkdown.sourceIndices);
    this._editKeep = keep;
    this.renderPendingDeletions();
    this._lines = null;
    this.applyAnnotations(nextMarkdown);
  },
  remapCapturesForTextChange(previous, next){
    let prefix = 0;
    const maxPrefix = Math.min(previous.length, next.length);
    while(prefix < maxPrefix && previous[prefix] === next[prefix]) prefix++;
    let suffix = 0;
    const maxSuffix = Math.min(previous.length - prefix, next.length - prefix);
    while(suffix < maxSuffix &&
      previous[previous.length - suffix - 1] === next[next.length - suffix - 1]) suffix++;
    const oldChangedEnd = previous.length - suffix;
    const delta = next.length - previous.length;
    ['mark', 'mask'].forEach(kind => {
      const capture = this.captures[kind];
      if(!capture) return;
      if(capture.start <= prefix) return;
      if(capture.start >= oldChangedEnd) capture.start += delta;
      else capture.start = prefix;
      capture.start = Math.max(0, Math.min(capture.start, next.length));
    });
  },
  onEditInput(){
    this.scheduleEditRender();
  },
  scheduleEditRender(){
    if(this.editRenderFrame !== null) return;
    this.editRenderFrame = requestAnimationFrame(() => {
      this.editRenderFrame = null;
      this.renderEdit();
    });
  },
  onEditKeydown(e){
    if(e.key === 'Escape' && !this.escapeCommands) return;
    if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); this.endInlineEdit(true); return; }
    if(e.key === 'Tab'){
      e.preventDefault();
      const start = this.dom.captureInput.selectionStart, end = this.dom.captureInput.selectionEnd;
      this.dom.captureInput.setRangeText('\t', start, end, 'end');
      this.onEditInput();
      return;
    }
    if(e.isComposing || this.composing) return;
    const k = e.key, mod = e.ctrlKey || e.metaKey;
    // The hidden field is 1px wide, so its own idea of a "line" is useless. Up / Down / Page and the line
    // edges are computed from the visible layout; everything else — arrows, word jumps, select, undo,
    // clipboard, dead keys — is the browser's native editing, untouched.
    const step = { ArrowUp:-1, ArrowDown:1, PageUp:-4, PageDown:4 }[k];
    if(step && !(mod && k.startsWith('Arrow'))){ e.preventDefault(); this.editVertical(step, e.shiftKey); return; }
    const edge = ((k === 'Home' && !mod) || (k === 'ArrowLeft' && e.metaKey)) ? 'start'
               : ((k === 'End' && !mod) || (k === 'ArrowRight' && e.metaKey)) ? 'end' : null;
    if(edge){ e.preventDefault(); this.editLineEdge(edge, e.shiftKey); return; }
    this._vx = null;
    this.scheduleEditRender();
  },
  editLines(){
    // The visible lines, from the rendered spans: [{ top, first, last }] (cached until the next rebuild).
    if(this._lines) return this._lines;
    const lines = [];
    this.textView.charEls.forEach((el, i) => {
      const top = el.offsetTop, last = lines[lines.length - 1];
      if(last && last.top === top) last.last = i; else lines.push({ top, first:i, last:i });
    });
    return (this._lines = lines);
  },
  editEnds(){
    const ta = this.dom.captureInput, s = ta.selectionStart, e = ta.selectionEnd;
    return ta.selectionDirection === 'backward' ? [e, s] : [s, e]; // [anchor, focus]
  },
  editSelect(anchor, focus){
    this.dom.captureInput.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? 'backward' : 'forward');
    this.renderEdit();
  },
  editVertical(step, extend){
    const lines = this.editLines(), els = this.textView.charEls, n = els.length;
    if(!n) return;
    const [anchor, focus] = this.editEnds();
    const at = Math.min(focus, n - 1);
    let li = lines.findIndex(l => at >= l.first && at <= l.last);
    if(li < 0) li = 0;
    if(this._vx == null) this._vx = focus >= n ? els[n - 1].offsetLeft + els[n - 1].offsetWidth : els[focus].offsetLeft;
    const ti = li + step;
    let target;
    if(ti < 0) target = 0;                  // above the first line: the start of the text
    else if(ti >= lines.length) target = n; // below the last line: the end
    else {
      const l = lines[ti];
      target = l.first;
      let best = Infinity;
      for(let i = l.first; i <= l.last; i++){ // keep the column you were in
        const dist = Math.abs(els[i].offsetLeft - this._vx);
        if(dist < best){ best = dist; target = i; }
      }
    }
    this.editSelect(extend ? anchor : target, target);
  },
  editLineEdge(edge, extend){
    const lines = this.editLines(), n = this.textView.charEls.length;
    if(!n) return;
    const [anchor, focus] = this.editEnds();
    const at = Math.min(focus, n - 1);
    const l = lines.find(x => at >= x.first && at <= x.last) || lines[0];
    const target = edge === 'start' ? l.first : Math.min(l.last + 1, n);
    this._vx = null;
    this.editSelect(extend ? anchor : target, target);
  },
  editIndexFromEvent(e){
    const el = e.target && e.target.closest && e.target.closest('.char');
    if(!el) return null;
    const r = el.getBoundingClientRect();
    return Number(el.dataset.idx) + (e.clientX > r.left + r.width / 2 ? 1 : 0);
  },
  onEditMouseDown(e){
    const pos = this.editIndexFromEvent(e);
    if(pos === null) return;
    const [anchor] = this.editEnds();
    this._vx = null;
    this._drag = { anchor: e.shiftKey ? anchor : pos };
    this.editSelect(this._drag.anchor, pos);
  },
  onEditMouseMove(e){
    if(!(e.buttons & 1)){ this._drag = null; return; }
    const pos = this.editIndexFromEvent(e);
    if(pos !== null) this.editSelect(this._drag.anchor, pos);
  },
  onEditDblClick(e){
    const pos = this.editIndexFromEvent(e);
    if(pos === null) return;
    const tv = this.textView, i = Math.min(pos, tv.charEls.length - 1);
    const w = tv.wordIndexForChar[i];
    if(w === undefined || w < 0) return;
    const [s, en] = tv.wordRanges[w];
    this.editSelect(s, en + 1);
  },

  /* ----- lesson editor modal ----- */
  openModal(preset = {}){
    this.dom.lessonForm.reset();
    this.dom.lfWpm.value = '30';
    this.dom.lfAcc.value = '95';
    // Opened from a course's + button: pre-fill that course, still editable.
    this.dom.lfCourse.value = preset.course || '';
    this.dom.lfOrder.value = preset.order ?? '';
    this.dom.modalScrim.classList.add('open');
    setTimeout(() => { if(this.dom.modalScrim.classList.contains('open')) this.dom.lfTitle.focus(); }, 50);
  },
  showActionModal({ title, message = '', label = '', value = '', input = true, confirm = 'OK', cancel = 'Cancel' }){
    return new Promise(resolve => {
      const d = this.dom;
      d.actionModalTitle.textContent = title;
      d.actionModalMessage.textContent = message;
      d.actionModalField.hidden = !input;
      d.actionModalLabel.textContent = label;
      d.actionModalInput.value = value;
      d.actionModalConfirm.textContent = confirm;
      d.actionModalCancel.textContent = cancel;
      d.actionModalScrim.classList.add('open');
      const finish = result => {
        d.actionModalScrim.classList.remove('open');
        d.actionModalConfirm.removeEventListener('click', onConfirm);
        d.actionModalCancel.removeEventListener('click', onCancel);
        d.actionModalClose.removeEventListener('click', onCancel);
        d.actionModalScrim.removeEventListener('click', onBackdrop);
        resolve(result);
      };
      const onConfirm = () => finish(input ? d.actionModalInput.value : true);
      const onCancel = () => finish(null);
      const onBackdrop = e => { if(e.target === d.actionModalScrim) onCancel(); };
      d.actionModalConfirm.addEventListener('click', onConfirm);
      d.actionModalCancel.addEventListener('click', onCancel);
      d.actionModalClose.addEventListener('click', onCancel);
      d.actionModalScrim.addEventListener('click', onBackdrop);
      setTimeout(() => (input ? d.actionModalInput : d.actionModalConfirm).focus(), 30);
    });
  },
  showNotice(title, message){
    return this.showActionModal({ title, message, input:false, cancel:'Close' });
  },
  async resetLocalData(){
    const confirmed = await this.showActionModal({
      title:'Reset all local data?',
      message:'This permanently deletes custom lessons, saved progress, statistics, badges, marks, course settings, and other Pomoudying data in this browser. Published lessons will return with their default state. This cannot be undone.',
      input:false,
      confirm:'Reset all'
    });
    if(!confirmed) return;
    if(!Storage.clearLocalData()){
      await this.showNotice('Reset incomplete', 'The browser did not allow all Pomoudying data to be cleared. Try again after checking your browser storage settings.');
      return;
    }
    window.location.reload();
  },
  closeModal(){
    this.dom.modalScrim.classList.remove('open');
  },
  submitLessonForm(e){
    e.preventDefault();
    const title = this.dom.lfTitle.value.trim();
    const courseTitle = this.dom.lfCourse.value.trim() || 'My Lessons';
    const order = optionalOrder(this.dom.lfOrder.value);
    const text = normalizeLessonText(this.dom.lfText.value);
    const targetWPM = clamp(parseInt(this.dom.lfWpm.value, 10) || 30, 5, 200);
    const targetAccuracy = clamp(parseInt(this.dom.lfAcc.value, 10) || 95, 50, 100);
    if(!title || !text) return;
    const lesson = {
      id: uid('custom'), title, course: courseTitle, text, targetWPM, targetAccuracy,
      ...(order !== null ? { order } : {}),
      custom:true
    };
    this.customLessons.push(lesson);
    this.trackSessionLessonChange(lesson.id);
    Storage.saveLessons(this.customLessons);
    this.closeModal();
    this.renderSidebar();
    this.loadLesson(lesson, courseTitle, { ready:true });
    this.bus.dispatchEvent(new CustomEvent('lessonAdded', { detail:{ lessonId:lesson.id } }));
  },
  async renameLesson(id){
    const lesson = this.customLessons.find(l => l.id === id);
    const found = this.findLesson(id);
    const target = lesson || (found && found.lesson);
    if(!target) return;
    const title = await this.showActionModal({ title:'Rename lesson', label:'Lesson name', value:target.title });
    if(title === null) return;
    const value = title.trim();
    if(!value || value === target.title) return;
    if(lesson) lesson.title = value;
    else this.saveLessonMetadata(id, { title:value });
    if(lesson) this.trackSessionLessonChange(id);
    if(this.currentLesson && this.currentLesson.id === id){
      this.dom.lessonTitle.textContent = value;
      const refreshed = this.findLesson(id);
      if(refreshed) this.currentLesson = refreshed.lesson;
    }
    if(lesson) Storage.saveLessons(this.customLessons);
    this.renderSidebar();
  },
  duplicateLesson(id){
    const entry = this.findLessonEntry(id);
    if(!entry || this.deletedLessons.has(id)) return;
    const source = entry.lesson;
    const existingTitles = new Set(this.getAllCourses()
      .flatMap(course => course.lessons.map(lesson => lesson.title.toLowerCase())));
    const baseTitle = `Copy of ${source.title}`;
    let title = baseTitle;
    for(let suffix = 2; existingTitles.has(title.toLowerCase()); suffix++){
      title = `${baseTitle} (${suffix})`;
    }
    const lesson = {
      id:uid('custom'),
      title,
      course:source.course || entry.courseTitle || 'My Lessons',
      ...(entry.courseId ? { courseId:entry.courseId } : {}),
      text:source.text,
      targetWPM:source.targetWPM ?? 30,
      targetAccuracy:source.targetAccuracy ?? 95,
      ...(source.order != null ? { order:source.order } : {}),
      ...(source.courseOrder != null ? { courseOrder:source.courseOrder } : {}),
      ...(Array.isArray(source.objectives)
        ? { objectives:source.objectives.map(objective => isRecord(objective) ? { ...objective } : objective) }
        : {}),
      ...(Array.isArray(source.topics) ? { topics:source.topics.slice() } : {}),
      custom:true
    };
    this.customLessons.push(lesson);
    this.trackSessionLessonChange(lesson.id);
    Storage.saveLessons(this.customLessons);
    this.renderSidebar();
    this.loadLesson(lesson, lesson.course, { ready:true });
    this.showPill('edit', 'Copy created. Press Esc, then i to edit the text.', 2200);
    this.bus.dispatchEvent(new CustomEvent('lessonAdded', { detail:{ lessonId:lesson.id } }));
  },
  async copyLessonId(id){
    const entry = this.findLessonEntry(id);
    if(!entry) return;
    this.showPill('edit', await this.copyText(entry.lesson.id)
      ? `Copied lesson ID: ${entry.lesson.id}`
      : 'Could not copy lesson ID', 1400);
  },
  async editLessonId(id){
    const entry = this.findLessonEntry(id);
    if(!entry) return;
    const value = await this.showActionModal({
      title:'Edit lesson ID',
      message:'Changing this ID migrates saved scores, marks, positions, and overrides. Static-pack changes are local until exported.',
      label:'Lesson ID',
      value:entry.lesson.id
    });
    if(value === null) return;
    const nextId = value.trim();
    if(!nextId){
      await this.showNotice('Lesson ID required', 'Enter a non-empty ID.');
      return;
    }
    if(nextId === entry.lesson.id) return;
    if(this.lessonIdInUse(nextId, entry.lesson.id)){
      await this.showNotice('Lesson ID already used', `Another lesson or saved record already uses "${nextId}".`);
      return;
    }
    this.changeLessonId(entry.lesson.id, nextId);
  },
  lessonIdInUse(id, exceptId){
    if(id === exceptId) return false;
    if(this.lessonIdAliases[id] === exceptId) return false;
    if(this.findLessonEntry(id)) return true;
    const stats = Storage.loadStats();
    return Object.prototype.hasOwnProperty.call(stats, id) ||
      Object.prototype.hasOwnProperty.call(this.positions, id) ||
      Object.prototype.hasOwnProperty.call(this.overrides, id) ||
      this.deletedLessons.has(id) ||
      this.marks.some(mark => mark.lessonId === id) ||
      this.sessionLessonVisits.has(id) ||
      this.exportSelection.has(id) ||
      this.templateUndo.some(entry => entry.lessonId === id) ||
      this.templateRedo.some(entry => entry.lessonId === id);
  },
  generateTitleBasedId(title, existingIds){
    const words = String(title).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) || ['lesson'];
    const fragment = word => {
      const length = Math.min(word.length, 2 + Math.floor(Math.random() * 3));
      const start = Math.floor(Math.random() * (word.length - length + 1));
      return word.slice(start, start + length);
    };
    const parts = words.map(fragment);
    if(parts.length === 1){
      const word = words[0];
      parts.push(word.length > 3 ? fragment(word) : 'id');
    }
    if(words.every((word, index) => parts[index] === word)){
      parts.push(Math.random().toString(36).slice(2, 4).padEnd(2, '0'));
    }
    const base = parts.join('-');
    let candidate = base, suffix = 2;
    while(existingIds.has(candidate)) candidate = `${base}-${suffix++}`;
    return candidate;
  },
  generateLessonId(title, exceptId){
    const existingIds = new Set(this.getCanonicalLessons()
      .map(entry => entry.lesson.id).filter(id => id !== exceptId));
    const stats = Storage.loadStats();
    [Object.keys(stats), Object.keys(this.positions), Object.keys(this.overrides),
      Array.from(this.deletedLessons), this.marks.map(mark => mark.lessonId),
      Array.from(this.sessionLessonVisits), Array.from(this.exportSelection),
      this.templateUndo.map(entry => entry.lessonId), this.templateRedo.map(entry => entry.lessonId)]
      .forEach(ids => ids.forEach(id => { if(id !== exceptId) existingIds.add(id); }));
    return this.generateTitleBasedId(title, existingIds);
  },
  generateAndSaveLessonId(id){
    const entry = this.findLessonEntry(id);
    if(!entry) return;
    const nextId = this.generateLessonId(entry.lesson.title, entry.lesson.id);
    if(this.changeLessonId(entry.lesson.id, nextId)){
      this.showPill('edit', `Generated lesson ID: ${nextId}`, 1600);
    }
  },
  changeLessonId(id, nextId){
    const entry = this.findLessonEntry(id);
    if(!entry || !nextId || this.lessonIdInUse(nextId, id)) return false;
    if(entry.kind === 'custom'){
      const custom = this.customLessons.slice().reverse().find(lesson => lesson.id === id);
      if(!custom) return false;
      custom.id = nextId;
      Storage.saveLessons(this.customLessons);
    }else if(entry.sourceId === nextId){
      delete this.lessonIdAliases[entry.sourceId];
    }else{
      this.lessonIdAliases[entry.sourceId] = nextId;
    }
    this.trackSessionLessonChange(nextId, id);
    Object.keys(this.lessonIdAliases).forEach(sourceId => {
      if(this.lessonIdAliases[sourceId] === id) this.lessonIdAliases[sourceId] = nextId;
    });
    if(this.overrides[id] !== undefined){
      this.overrides[nextId] = this.overrides[id];
      delete this.overrides[id];
      Storage.saveOverrides(this.overrides);
    }
    const stats = Storage.loadStats();
    if(Object.prototype.hasOwnProperty.call(stats, id)){
      stats[nextId] = stats[id];
      delete stats[id];
      Storage.saveStats(stats);
    }
    if(Object.prototype.hasOwnProperty.call(this.positions, id)){
      this.positions[nextId] = this.positions[id];
      delete this.positions[id];
      Storage.savePositions(this.positions);
    }
    let deletedChanged = false;
    if(this.deletedLessons.delete(id)){
      this.deletedLessons.add(nextId);
      deletedChanged = true;
    }
    if(deletedChanged) Storage.saveDeletedLessons(Array.from(this.deletedLessons));
    let marksChanged = false;
    this.marks.forEach(mark => {
      if(mark.lessonId === id){
        mark.lessonId = nextId;
        marksChanged = true;
      }
    });
    if(marksChanged) Storage.saveMarks(this.marks);
    if(this.exportSelection.delete(id)) this.exportSelection.add(nextId);
    if(this.sessionLessonVisits.delete(id)){
      this.sessionLessonVisits.add(nextId);
      try{ sessionStorage.setItem(SESSION_VISITS_KEY, JSON.stringify([...this.sessionLessonVisits])); }catch(e){ console.warn('Pomoudying: could not save lesson visit state', e); }
    }
    [this.templateUndo, this.templateRedo].forEach(history => {
      history.forEach(item => { if(item.lessonId === id) item.lessonId = nextId; });
    });
    const prefs = Storage.loadPrefs();
    if(prefs.lastLessonId === id){
      prefs.lastLessonId = nextId;
      Storage.savePrefs(prefs);
    }
    Storage.saveLessonIdAliases(this.lessonIdAliases);
    if(this.currentLesson && this.currentLesson.id === id){
      const refreshed = this.findLesson(nextId);
      if(refreshed) this.currentLesson = refreshed.lesson;
      this.savePref('lastLessonId', nextId);
    }
    this.updateGlobalStats();
    this.renderSidebar();
    this.bus.dispatchEvent(new CustomEvent('lessonIdChanged', { detail:{ previousId:id, lessonId:nextId } }));
    return true;
  },
  async assignLessonCourse(id){
    const lesson = this.customLessons.find(l => l.id === id);
    const found = this.findLesson(id);
    const target = lesson || (found && found.lesson);
    if(!target) return;
    const course = await this.showActionModal({ title:'Assign to course', label:'Course name', value:target.course || found.courseTitle || 'My Lessons' });
    if(course === null) return;
    const value = course.trim() || 'My Lessons';
    if(value === target.course) return;
    const destinationCourse = this.getAllCourses().find(item => courseKey(item.title) === courseKey(value));
    const destinationCourseId = destinationCourse
      ? (normalizeCourseId(destinationCourse.courseId) || courseKey(destinationCourse.title))
      : courseKey(value);
    if(lesson) {
      lesson.course = value;
      lesson.courseId = destinationCourseId;
      this.trackSessionLessonChange(id);
      Storage.saveLessons(this.customLessons);
    } else this.saveLessonMetadata(id, { course:value, courseId:destinationCourseId });
    if(this.currentLesson && this.currentLesson.id === id){
      const refreshed = this.findLesson(id);
      if(refreshed){
        this.currentLesson = refreshed.lesson;
        this.dom.courseTag.textContent = refreshed.courseTitle;
      }
    }
    this.renderSidebar();
  },
  async setLessonOrder(id){
    const found = this.findLessonEntry(id);
    if(!found) return;
    const value = await this.showActionModal({ title:'Set lesson order', message:'Lower numbers come first. Leave blank for automatic order.', label:'Order', value:found.lesson.order ?? '' });
    if(value === null) return;
    const order = value.trim() === '' ? null : optionalOrder(value);
    if(value.trim() !== '' && order === null){
      await this.showNotice('Invalid order', 'Please enter a valid whole number.');
      return;
    }
    if(found.kind === 'custom'){
      const target = this.customLessons.slice().reverse().find(lesson => lesson.id === id);
      if(target){
        if(order === null) delete target.order;
        else target.order = order;
        this.trackSessionLessonChange(id);
        Storage.saveLessons(this.customLessons);
      }
    }else{
      const current = this.overrides[id];
      const override = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {};
      if(order === null) delete override.order;
      else override.order = order;
      if(Object.keys(override).length) this.overrides[id] = override;
      else delete this.overrides[id];
      Storage.saveOverrides(this.overrides);
    }
    this.renderSidebar();
  },
  saveLessonMetadata(id, changes){
    const existing = this.overrides[id];
    const metadata = typeof existing === 'string'
      ? { text:existing }
      : existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
    this.overrides[id] = { ...metadata, ...changes };
    this.trackSessionLessonChange(id);
    Storage.saveOverrides(this.overrides);
  },
  trackSessionLessonChange(id, previousId = null){
    if(typeof previousId === 'string' && previousId) this.sessionLessonChanges.delete(previousId);
    if(typeof id === 'string' && id) this.sessionLessonChanges.add(id);
    Storage.saveSessionLessonChanges(this.sessionIdentity.sessionId, Array.from(this.sessionLessonChanges));
    this.updateExportButton();
  },
  async deleteLesson(id){
    const found = this.findLesson(id);
    const lesson = found && found.lesson;
    if(!lesson) return;
    if(!await this.showActionModal({ title:'Delete lesson?', message:`Delete "${lesson.title}"? This cannot be undone.`, input:false, confirm:'Delete' })) return;
    this.exportSelection.delete(id);
    this.sessionLessonChanges.delete(id);
    Storage.saveSessionLessonChanges(this.sessionIdentity.sessionId, Array.from(this.sessionLessonChanges));
    this.customLessons = this.customLessons.filter(l => l.id !== id);
    this.deletedLessons.add(id);
    Storage.saveDeletedLessons(Array.from(this.deletedLessons));
    Storage.saveLessons(this.customLessons);
    this.renderSidebar();
    if(this.currentLesson && this.currentLesson.id === id){
      const next = this.getAllCourses().flatMap(course => course.lessons.map(lesson => ({ lesson, courseTitle:course.title })))[0];
      if(next) this.loadLesson(next.lesson, next.courseTitle);
    }
  },
  async renameCourse(title){
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(title));
    if(!course) return;
    const nextTitle = await this.showActionModal({ title:'Rename course', label:'Course name', value:course.title });
    if(nextTitle === null) return;
    const value = nextTitle.trim();
    if(!value){
      await this.showNotice('Course name required', 'Enter a name for this course.');
      return;
    }
    if(value === course.title) return;
    const oldKey = courseKey(course.title);
    const newKey = courseKey(value);
    const customIds = new Set(this.customLessons.map(lesson => lesson.id));
    let updatedCustomLesson = false;
    course.lessons.forEach(lesson => {
      if(customIds.has(lesson.id)){
        const custom = this.customLessons.find(item => item.id === lesson.id);
        if(custom){ custom.course = value; this.trackSessionLessonChange(lesson.id); updatedCustomLesson = true; }
      }else this.saveLessonMetadata(lesson.id, { course:value });
    });
    if(updatedCustomLesson) Storage.saveLessons(this.customLessons);
    if(this.courseSequence.includes(oldKey)){
      this.courseSequence = Array.from(new Set(this.courseSequence.map(key => key === oldKey ? newKey : key)));
      this.savePref('courseSequence', this.courseSequence);
    }
    if(this.collapsedCourses.delete(oldKey)){
      this.collapsedCourses.add(newKey);
      this.savePref('collapsedCourses', Array.from(this.collapsedCourses));
    }
    if(this.currentLesson && course.lessons.some(lesson => lesson.id === this.currentLesson.id)){
      const found = this.findLesson(this.currentLesson.id);
      if(found){
        this.currentLesson = found.lesson;
        this.dom.courseTag.textContent = found.courseTitle;
      }
    }
    this.renderSidebar();
  },
  async copyCourseId(title){
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(title));
    if(!course) return;
    const courseId = normalizeCourseId(course.courseId) || courseKey(course.title);
    this.showPill('edit', await this.copyText(courseId) ? `Copied course ID: ${courseId}` : 'Could not copy course ID', 1400);
  },
  async editCourseId(title){
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(title));
    if(!course) return;
    const value = await this.showActionModal({
      title:'Edit course ID',
      message:'The ID is included in selected-lesson exports. Leave blank to use the normalized course title.',
      label:'Course ID',
      value:normalizeCourseId(course.courseId) || courseKey(course.title)
    });
    if(value === null) return;
    this.saveCourseId(course.title, normalizeCourseId(value) || courseKey(course.title));
  },
  generateCourseId(title){
    const otherIds = new Set(this.getAllCourses()
      .filter(course => courseKey(course.title) !== courseKey(title))
      .map(course => normalizeCourseId(course.courseId) || courseKey(course.title)));
    return this.generateTitleBasedId(title, otherIds);
  },
  generateAndSaveCourseId(title){
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(title));
    if(!course) return;
    const courseId = this.generateCourseId(course.title);
    this.saveCourseId(course.title, courseId);
    this.showPill('edit', `Generated course ID: ${courseId}`, 1600);
  },
  saveCourseId(title, value){
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(title));
    if(!course) return;
    const courseId = normalizeCourseId(value) || courseKey(course.title);
    const customIds = new Set(this.customLessons.map(lesson => lesson.id));
    let lessonsChanged = false, overridesChanged = false;
    course.lessons.forEach(lesson => {
      if(customIds.has(lesson.id)){
        const custom = this.customLessons.slice().reverse().find(item => item.id === lesson.id);
        if(custom){ custom.courseId = courseId; this.trackSessionLessonChange(lesson.id); lessonsChanged = true; }
      }else{
        const existing = this.overrides[lesson.id];
        const metadata = typeof existing === 'string'
          ? { text:existing }
          : existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
        this.overrides[lesson.id] = { ...metadata, courseId };
        this.trackSessionLessonChange(lesson.id);
        overridesChanged = true;
      }
    });
    if(lessonsChanged) Storage.saveLessons(this.customLessons);
    if(overridesChanged) Storage.saveOverrides(this.overrides);
    this.renderSidebar();
  },
  async deleteCourse(title){
    const course = this.getAllCourses().find(item => courseKey(item.title) === courseKey(title));
    if(!course) return;
    if(!await this.showActionModal({
      title:'Delete course?',
      message:`Delete "${course.title}" and all ${course.lessons.length} lessons in it? This cannot be undone.`,
      input:false,
      confirm:'Delete'
    })) return;
    const ids = new Set(course.lessons.map(lesson => lesson.id));
    this.exportSelection.forEach(id => { if(ids.has(id)) this.exportSelection.delete(id); });
    this.customLessons = this.customLessons.filter(lesson => !ids.has(lesson.id));
    ids.forEach(id => this.sessionLessonChanges.delete(id));
    Storage.saveSessionLessonChanges(this.sessionIdentity.sessionId, Array.from(this.sessionLessonChanges));
    ids.forEach(id => this.deletedLessons.add(id));
    Storage.saveDeletedLessons(Array.from(this.deletedLessons));
    Storage.saveLessons(this.customLessons);
    const courseKeyToDelete = courseKey(course.title);
    if(this.courseSequence.includes(courseKeyToDelete)){
      this.courseSequence = this.courseSequence.filter(key => key !== courseKeyToDelete);
      this.savePref('courseSequence', this.courseSequence);
    }
    if(this.collapsedCourses.delete(courseKeyToDelete)){
      this.savePref('collapsedCourses', Array.from(this.collapsedCourses));
    }
    const deletedCurrentLesson = this.currentLesson && ids.has(this.currentLesson.id);
    this.renderSidebar();
    if(deletedCurrentLesson){
      const next = this.getAllCourses().flatMap(item => item.lessons.map(lesson => ({ lesson, courseTitle:item.title })))[0];
      if(next) this.loadLesson(next.lesson, next.courseTitle);
    }
  },

  /* ----- export / import of a visitor's own lessons and their marks -----
     GitHub Pages has no backend, so a visitor's custom lessons live only
     in their own browser's localStorage — private to them, never seen by you or
     other visitors. This is the escape hatch: a visitor who wants to hand you a
     lesson they wrote can export it to a plain JSON file and send it to you
     however they like (email, a GitHub issue, a PR adding it to lessons/). You
     decide whether to fold it into a static pack in a future commit.
     Marks and masks can travel in a fresh-ID lesson bundle or through their own
     file and controls, so annotations stay attached when lesson IDs change. */
  downloadJson(payload, filename){
    const blob = new Blob([payload], { type:'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  downloadText(payload, filename){
    const blob = new Blob([payload], { type:'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  buildStatsExport(){
    const runs = Storage.loadRunHistory();
    const courses = this.getAllCourses().map(course => ({
      courseId:course.courseId || courseKey(course.title),
      title:course.title,
      lessonIds:course.lessons.map(lesson => lesson.id)
    }));
    const sessions = new Map();
    runs.forEach(run => {
      if(typeof run.sessionId !== 'string' || !run.sessionId) return;
      let session = sessions.get(run.sessionId);
      if(!session){
        session = {
          sessionId:run.sessionId,
          firstRunAt:run.startedAt,
          lastRunAt:run.completedAt,
          runCount:0,
          totalTypingTimeMs:0,
          courseIds:[],
          lessonIds:[]
        };
        sessions.set(run.sessionId, session);
      }
      session.runCount++;
      session.totalTypingTimeMs += finiteStat(run.stats && run.stats.elapsedMs) || 0;
      if(run.startedAt && (!session.firstRunAt || run.startedAt < session.firstRunAt)) session.firstRunAt = run.startedAt;
      if(run.completedAt && (!session.lastRunAt || run.completedAt > session.lastRunAt)) session.lastRunAt = run.completedAt;
      if(run.courseId && !session.courseIds.includes(run.courseId)) session.courseIds.push(run.courseId);
      if(run.lessonId && !session.lessonIds.includes(run.lessonId)) session.lessonIds.push(run.lessonId);
    });
    if(!sessions.has(this.sessionIdentity.sessionId)){
      sessions.set(this.sessionIdentity.sessionId, {
        sessionId:this.sessionIdentity.sessionId,
        startedAt:this.sessionIdentity.startedAt,
        runCount:0,
        totalTypingTimeMs:0,
        courseIds:[],
        lessonIds:[]
      });
    }
    const courseStats = new Map(courses.map(course => [course.courseId, course]));
    runs.forEach(run => {
      if(!run.courseId || courseStats.has(run.courseId)) return;
      courseStats.set(run.courseId, {
        courseId:run.courseId,
        title:run.courseTitle || run.courseId,
        lessonIds:[]
      });
    });

    return {
      format:'pomoudying-user-stats.v1',
      exportedAt:new Date().toISOString(),
      app:{ name:'Pomoudying', statsSchemaVersion:1, historyNote:'Run-by-run history is recorded from the first export feature release; earlier activity is available only in lesson aggregates.' },
      identity:{
        userId:this.identity.userId,
        firstSeenAt:this.identity.firstSeenAt,
        idGeneratedAt:this.identity.idGeneratedAt,
        idStrategy:this.identity.idStrategy,
        persistent:this.identity.persistent !== false,
        currentSessionId:this.sessionIdentity.sessionId,
        currentSessionStartedAt:this.sessionIdentity.startedAt,
        sessionPersistent:this.sessionIdentity.persistent !== false
      },
      summary:{ ...collectGlobalStats(Storage.loadStats()), longestCleanStreak:this.achievements.longestCleanStreak },
      fragmentCoverage:fragmentCoverageForProgress(this.achievements),
      strokeReports:normalizeStrokeReports(this.achievements.strokeReports),
      courses,
      runSummary:this.summarizeRuns(runs),
      courseStats:Array.from(courseStats.values(), course => ({
        courseId:course.courseId,
        title:course.title,
        ...this.summarizeRuns(runs.filter(run => run.courseId === course.courseId))
      })),
      lessonRunStats:Object.fromEntries(Array.from(
        runs.reduce((groups, run) => {
          if(!run.lessonId) return groups;
          if(!groups.has(run.lessonId)) groups.set(run.lessonId, []);
          groups.get(run.lessonId).push(run);
          return groups;
        }, new Map()),
        ([lessonId, lessonRuns]) => [lessonId, {
          title:lessonRuns[lessonRuns.length - 1].lessonTitle || lessonId,
          courseIds:Array.from(new Set(lessonRuns.map(run => run.courseId).filter(Boolean))),
          ...this.summarizeRuns(lessonRuns)
        }]
      )),
      lessonStats:Storage.loadStats(),
      sessions:Array.from(sessions.values()),
      runs
    };
  },
  summarizeRuns(runs){
    const hasCleanStreak = runs.some(run => {
      const cleanStreak = finiteStat(run.stats && run.stats.longestCleanStreak);
      return Number.isSafeInteger(cleanStreak) && cleanStreak >= 0;
    });
    const totals = runs.reduce((result, run) => {
      const stats = run.stats || {};
      result.typingTimeMs += finiteStat(stats.elapsedMs) || 0;
      result.readingTimeMs += finiteStat(stats.readingTimeMs) || 0;
      result.keystrokes += finiteStat(stats.keystrokes) || 0;
      result.correctKeystrokes += finiteStat(stats.correctKeystrokes) || 0;
      result.weightedCorrectKeystrokes += finiteStat(stats.weightedCorrectKeystrokes)
        ?? finiteStat(stats.correctKeystrokes)
        ?? Math.max(0, (finiteStat(stats.keystrokes) || 0) - (finiteStat(stats.errors) || 0));
      result.errors += finiteStat(stats.errors) || 0;
      result.backspaces += finiteStat(stats.backspaces) || 0;
      const cleanStreak = finiteStat(stats.longestCleanStreak);
      if(Number.isSafeInteger(cleanStreak) && cleanStreak >= 0){
        result.longestCleanStreak = Math.max(result.longestCleanStreak, cleanStreak);
      }
      const wpm = finiteStat(stats.wpm);
      const accuracy = finiteStat(stats.accuracy);
      if(wpm !== null){ result.wpmTotal += wpm; result.wpmCount++; }
      if(accuracy !== null){ result.accuracyTotal += accuracy; result.accuracyCount++; }
      return result;
    }, {
      typingTimeMs:0, readingTimeMs:0, keystrokes:0, correctKeystrokes:0, weightedCorrectKeystrokes:0,
      errors:0, backspaces:0, longestCleanStreak:0,
      wpmTotal:0, wpmCount:0, accuracyTotal:0, accuracyCount:0
    });
    return {
      runCount:runs.length,
      totalTypingTimeMs:totals.typingTimeMs,
      totalReadingTimeMs:totals.readingTimeMs,
      keystrokes:totals.keystrokes,
      correctKeystrokes:totals.correctKeystrokes,
      weightedCorrectKeystrokes:totals.weightedCorrectKeystrokes,
      errors:totals.errors,
      backspaces:totals.backspaces,
      averageWpm:totals.wpmCount ? Math.round(totals.wpmTotal / totals.wpmCount) : null,
      averageAccuracy:totals.accuracyCount ? Math.round(totals.accuracyTotal / totals.accuracyCount) : null,
      longestCleanStreak:hasCleanStreak ? totals.longestCleanStreak : null
    };
  },
  exportStats(){
    const data = this.buildStatsExport();
    this.downloadJson(JSON.stringify(data, null, 2), `pomoudying-stats-${new Date().toISOString().slice(0,10)}.json`);
  },
  buildStatsArchive(){
    const records = new Map();
    const profiles = [
      ...this.staticPeerStats,
      ...Storage.loadOtherUserStats(),
      this.buildStatsExport()
    ];
    profiles.forEach(profile => {
      if(!isRecord(profile)) return;
      const userId = typeof profile.userId === 'string' ? profile.userId.trim()
        : isRecord(profile.identity) && typeof profile.identity.userId === 'string'
          ? profile.identity.userId.trim()
          : '';
      if(!userId) return;
      const normalized = profile.userId === userId ? profile : { ...profile, userId };
      const current = records.get(userId);
      records.set(userId, current ? mergePeerStats(current, normalized) : normalized);
    });
    return {
      format:PEER_STATS_ARCHIVE_FORMAT,
      exportedAt:new Date().toISOString(),
      records:Array.from(records.values())
    };
  },
  async exportAllStats(){
    try{
      const archive = this.buildStatsArchive();
      this.downloadJson(JSON.stringify(archive, null, 2), `pomoudying-all-stats-${new Date().toISOString().slice(0,10)}.json`);
    }catch(e){
      console.warn('Pomoudying: could not export all stats', e);
      await this.showNotice('Stats archive export failed', e && e.message
        ? e.message
        : 'The local or default-loaded stats could not be collected.');
    }
  },
  importOtherUserStats(json){
    const raw = typeof json === 'string' ? JSON.parse(json) : json;
    const normalized = normalizePeerStatsExport(raw);
    if(normalized.record.userId === this.identity.userId){
      throw new Error('This export has the same user ID as this browser. Only other users’ stats can be imported.');
    }
    const records = Storage.loadOtherUserStats();
    const index = records.findIndex(record => record.userId === normalized.record.userId);
    const peer = mergePeerStats(index < 0 ? {} : records[index], normalized.record);
    if(index < 0) records.push(peer);
    else records[index] = peer;
    Storage.saveOtherUserStats(records);
    this.strokeAtlasCache = null;
    this.updateFragmentSummary();
    this.updateStrokeSignals();
    return {
      status:index < 0 ? 'added' : 'updated',
      userId:peer.userId,
      runCount:Array.isArray(peer.runs) ? peer.runs.length : 0,
      courseCount:Array.isArray(peer.courses) ? peer.courses.length : 0,
      warnings:normalized.warnings
    };
  },
  async importOtherUserStatsFromFile(file){
    if(this.importingStats){
      await this.showNotice('Stats import in progress', 'Another stats file is already being imported.');
      return;
    }
    this.importingStats = true;
    try{
      if(file.size > 10 * 1024 * 1024){
        throw new Error('Stats files larger than 10 MB are not supported.');
      }
      const result = this.importOtherUserStats(await this.readTextFile(file));
      const action = result.status === 'added' ? 'Added' : 'Updated';
      let message = `${action} other-user stats for ${result.userId}. They are stored separately from this browser’s own stats.`;
      message += ` Saved ${result.runCount} run${result.runCount === 1 ? '' : 's'} and ${result.courseCount} course entr${result.courseCount === 1 ? 'y' : 'ies'}.`;
      if(result.warnings.length){
        message += ` Ignored malformed optional section${result.warnings.length === 1 ? '' : 's'}: ${result.warnings.join(', ')}.`;
      }
      this.openCommunityDashboard();
      await this.showNotice('Other-user stats imported', message);
    }catch(err){
      console.warn('Pomoudying: other-user stats import failed', err);
      await this.showNotice('Stats import failed', err && err.message
        ? err.message
        : 'That file could not be imported as Pomoudying user stats.');
    }finally{
      this.importingStats = false;
    }
  },
  async exportLessonScope(scope){
    if(this.editing){
      this.endInlineEdit(true);
      if(this.editing) return;
    }
    const lessons = this.collectLessonsForExport(scope);
    if(!lessons.length){
      const notice = scope === 'session'
        ? ['No session changes', 'Create or edit a lesson in this browser-tab session before exporting.']
        : scope === 'selected'
          ? ['Nothing selected', 'Select at least one lesson to export.']
          : ['No lessons to export', 'There are no lessons available in this course list.'];
      await this.showNotice(notice[0], notice[1]);
      return;
    }
    const prefix = scope === 'session'
      ? 'pomoudying-session-lessons'
      : scope === 'all' ? 'pomoudying-lessons-all' : 'pomoudying-lessons';
    if(this.lessonExportFormat === 'markdown'){
      this.downloadText(buildMarkdownLessonBundle(lessons), `${prefix}-${lessons.length}.txt`);
      return;
    }
    const payload = JSON.stringify({ exportedAt:new Date().toISOString(), format:'pomoudying-lessons.v1', lessons }, null, 2);
    this.downloadJson(payload, `${prefix}-${lessons.length}.json`);
  },
  async exportAllCoursesWithFreshIds(){
    if(this.editing){
      this.endInlineEdit(true);
      if(this.editing) return;
    }
    const courses = this.getAllCourses();
    if(!courses.length){
      await this.showNotice('No courses to export', 'There are no lessons available in the course list.');
      return;
    }
    const exportedAt = new Date().toISOString();
    const format = this.lessonExportFormat;
    const usedCourseIds = new Set(courses.map(course => normalizeCourseId(course.courseId) || courseKey(course.title)));
    const usedLessonIds = new Set(courses.flatMap(course => course.lessons.map(lesson => lesson.id)));
    const usedMarkIds = new Set(this.marks.map(mark => mark && mark.id).filter(Boolean));
    const usedMediaIds = new Set(this.marks.flatMap(mark => Array.isArray(mark && mark.media)
      ? mark.media.map(media => media && media.id).filter(Boolean)
      : []));
    const generateUniqueId = (prefix, existingIds) => {
      let id;
      do{ id = generatedId(prefix); }while(existingIds.has(id));
      existingIds.add(id);
      return id;
    };
    courses.forEach((course, index) => {
      const courseId = this.generateTitleBasedId(course.title, usedCourseIds);
      usedCourseIds.add(courseId);
      const courseOrder = (index + 1) * 10;
      const lessonIds = new Map();
      const lessons = course.lessons.map((lesson, lessonIndex) => {
        const lessonId = this.generateTitleBasedId(lesson.title, usedLessonIds);
        usedLessonIds.add(lessonId);
        lessonIds.set(lesson.id, lessonId);
        return {
          id:lessonId,
          title:lesson.title,
          text:lesson.text,
          course:course.title,
          courseId,
          targetWPM:lesson.targetWPM,
          targetAccuracy:lesson.targetAccuracy,
          order:(lessonIndex + 1) * 10,
          courseOrder,
          ...(Array.isArray(lesson.objectives) ? { objectives:lesson.objectives } : {}),
          ...(Array.isArray(lesson.topics) ? { topics:lesson.topics } : {})
        };
      });
      const lessonById = new Map(course.lessons.map(lesson => [lesson.id, lesson]));
      const marks = this.marks.filter(mark => mark && lessonIds.has(mark.lessonId)).map(mark => {
        const lesson = lessonById.get(mark.lessonId);
        return {
          ...mark,
          id:generateUniqueId('mark', usedMarkIds),
          lessonId:lessonIds.get(mark.lessonId),
          lessonTitle:lesson ? lesson.title : mark.lessonTitle,
          course:course.title,
          ...(Array.isArray(mark.media) ? {
            media:mark.media.map(media => ({
              ...media,
              id:generateUniqueId('media', usedMediaIds)
            }))
          } : {})
        };
      });
      const fileStem = `pomoudying-course-${String(index + 1).padStart(2, '0')}-${slugify(course.title) || 'course'}-fresh-ids`;
      if(format === 'markdown'){
        this.downloadText(buildMarkdownLessonBundle(lessons, marks), `${fileStem}.txt`);
        return;
      }
      const payload = JSON.stringify({
        exportedAt,
        format:'pomoudying-lessons.v1',
        course:course.title,
        courseId,
        order:courseOrder,
        lessons,
        marks
      }, null, 2);
      this.downloadJson(payload, `${fileStem}.json`);
    });
  },
  collectLessonsForExport(scope){
    const ids = scope === 'session' ? this.sessionLessonChanges : scope === 'selected' ? this.exportSelection : null;
    const lessonsById = new Map();
    this.getAllCourses().forEach((course, courseIndex) => course.lessons.forEach((lesson, lessonIndex) => {
      if((ids && !ids.has(lesson.id)) || lessonsById.has(lesson.id)) return;
      lessonsById.set(lesson.id, {
        id:lesson.id,
        title:lesson.title,
        text:lesson.text,
        course:lesson.course || course.title,
        courseId:course.courseId,
        targetWPM:lesson.targetWPM,
        targetAccuracy:lesson.targetAccuracy,
        order:(lessonIndex + 1) * 10,
        courseOrder:(courseIndex + 1) * 10,
        ...(Array.isArray(lesson.objectives) ? { objectives:lesson.objectives } : {}),
        ...(Array.isArray(lesson.topics) ? { topics:lesson.topics } : {})
      });
    }));
    return Array.from(lessonsById.values());
  },
  async exportMarks(){
    if(!this.marks.length){ await this.showNotice('Nothing to export', 'No marks or masks to export yet.'); return; }
    const payload = JSON.stringify({ exportedAt:new Date().toISOString(), format:'pomoudying-marks.v1', marks:this.marks }, null, 2);
    this.downloadJson(payload, `pomoudying-marks-${this.marks.length}.json`);
  },
  async importMarksFromFile(file){
    const reader = new FileReader();
    reader.onload = async () => {
      try{
        const data = JSON.parse(String(reader.result));
        const list = Array.isArray(data) ? data : (data && Array.isArray(data.marks) ? data.marks : null);
        if(!list || !list.length) throw new Error('That file does not contain a "marks" array.');
        const added = this.importMarks(list);
        this.renderMarks();
        await this.showNotice('Import complete', added
          ? `Imported ${added} mark${added === 1 ? '' : 's'}.`
          : 'No new marks were added — they are already saved or missing required fields.');
      }catch(err){
        console.warn('Pomoudying: mark import failed', err);
        await this.showNotice('Import failed', err && err.message ? err.message : 'That file did not look like a Pomoudying marks export.');
      }
    };
    reader.readAsText(file);
  },
  async importLessonsFromFile(file){
    if(this.importing){ await this.showNotice('Import in progress', 'A lesson import is already in progress.'); return; }
    this.importing = true;
    try{
      const source = await this.readTextFile(file);
      let data;
      try{
        data = JSON.parse(source);
      }catch(jsonError){
        if(!/\.(?:md|txt)$/i.test(file.name)) throw jsonError;
        const bundle = parseMarkdownLessonBundle(source, file.name);
        data = bundle
          ? { lessons:bundle.lessons, ...(bundle.marks.length ? { marks:bundle.marks } : {}) }
          : { lessons:[parseMarkdownLessonFile(source, file.name, true)] };
      }
      await this.importLessonData(data);
    }catch(err){
      if(this.importConflict) this.finishImportConflict('skip');
      console.warn('Pomoudying: import failed', err);
      await this.showNotice('Import failed', err && err.message ? err.message : 'That file did not look like a Pomoudying lessons export.');
    }finally{
      this.importing = false;
    }
  },
  readTextFile(file){
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error || new Error('That file could not be read.'));
      reader.readAsText(file);
    });
  },
  async importLessonData(data){
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.lessons) ? data.lessons : []);
    const markList = data && Array.isArray(data.marks) ? data.marks : [];
    const ovr = data && data.overrides && typeof data.overrides === 'object' && !Array.isArray(data.overrides) ? data.overrides : {};
    const idAliases = data && data.lessonIdAliases && typeof data.lessonIdAliases === 'object' && !Array.isArray(data.lessonIdAliases) ? data.lessonIdAliases : {};
    const deletedList = data && Array.isArray(data.deletedLessons) ? data.deletedLessons : [];
    if(!list.length && !Object.keys(ovr).length && !Object.keys(idAliases).length && !deletedList.length){
      throw new Error(markList.length
        ? 'That file contains marks, not lessons. Use Import marks to add them.'
        : 'That file did not look like a Pomoudying lessons export.');
    }
    // Apply aliases before deletions so a deleted lesson keeps its changed ID.
    const aliasCount = Object.keys(idAliases).length
      ? this.importLessonIdAliases(idAliases, list.map(lesson => lesson && lesson.id))
      : 0;
    // Restore deletions before adding lessons, so a lesson in the same file is
    // not hidden by an id that the export also lists as deleted.
    deletedList.forEach(id => { if(typeof id === 'string' && id) this.deletedLessons.add(id); });
    if(deletedList.length) Storage.saveDeletedLessons(Array.from(this.deletedLessons));

    const result = await this.processImportedLessons(list, (info) => this.promptImportConflict(info));
    const overrideCount = Object.keys(ovr).length ? this.importOverrides(ovr) : 0;
    const importedMarkCount = markList.length ? this.importMarks(markList) : 0;
    if(importedMarkCount) this.renderMarks();
    this.renderSidebar();

    const markNote = markList.length
      ? ` Imported ${plural(importedMarkCount, 'mark')}${markList.length > importedMarkCount
        ? `; skipped ${plural(markList.length - importedMarkCount, 'duplicate or invalid mark')}`
        : ''}.`
      : '';
    let message;
    if(list.length){
      message = this.describeImportResult(result);
    } else if(overrideCount){
      message = `Imported ${plural(overrideCount, 'lesson override')}.`;
    } else {
      message = 'No lesson changes were imported.';
    }
    const aliasNote = aliasCount ? ` Also imported ${plural(aliasCount, 'lesson ID change')}.` : '';
    await this.showNotice('Import complete', message + aliasNote + markNote);
  },
  describeImportResult(result){
    const changed = result.added + result.updated + result.versions;
    const details = [];
    if(result.added) details.push(`${result.added} new`);
    if(result.updated) details.push(`${result.updated} updated`);
    if(result.versions) details.push(`${result.versions} kept as a new version`);
    let message = changed
      ? `Imported ${plural(changed, 'lesson')}: ${details.join(', ')}.`
      : 'No lessons were changed.';
    if(result.restored) message += ` ${plural(result.restored, 'lesson')} restored.`;
    if(result.identical) message += ` ${plural(result.identical, 'lesson')} already had identical content and ${result.identical === 1 ? 'was' : 'were'} skipped.`;
    if(result.skipped) message += ` ${plural(result.skipped, 'conflict')} skipped.`;
    if(result.invalid) message += ` ${plural(result.invalid, 'entry', 'entries')} ${result.invalid === 1 ? 'was' : 'were'} not a valid lesson (title and text are required).`;
    return message;
  },
  async processImportedLessons(list, decide){
    const result = { added:0, updated:0, versions:0, identical:0, skipped:0, restored:0, invalid:0, conflicts:0 };
    let applyAllAction = null;
    let lessonsChanged = false, overridesChanged = false, deletedChanged = false;

    for(const raw of list){
      const incoming = normalizeImportedLesson(raw);
      if(!incoming){ result.invalid++; continue; }
      const existing = this.findLessonEntry(incoming.id);
      if(!existing){
        this.addImportedLesson(incoming, null, false);
        result.added++;
        lessonsChanged = true;
        if(this.deletedLessons.delete(incoming.id)) deletedChanged = true;
        continue;
      }
      const comparison = compareImportedLesson(existing.lesson, existing.courseTitle, incoming);
      if(comparison.same){
        if(this.deletedLessons.delete(existing.lesson.id)){ result.restored++; deletedChanged = true; }
        else result.identical++;
        continue;
      }
      result.conflicts++;
      let action = applyAllAction;
      if(!action){
        const answer = decide ? await decide({ incoming, existing, comparison }) : 'skip';
        if(answer && typeof answer === 'object'){
          action = answer.action;
          if(answer.applyAll) applyAllAction = action;
        } else {
          action = answer || 'skip';
        }
      }
      if(action === 'update'){
        this.applyImportedUpdate(existing, incoming);
        result.updated++;
        lessonsChanged = overridesChanged = true;
      } else if(action === 'new'){
        this.addImportedLesson(incoming, existing, true);
        result.versions++;
        lessonsChanged = true;
      } else {
        result.skipped++;
        continue;
      }
      if(this.deletedLessons.delete(incoming.id)) deletedChanged = true;
    }

    if(lessonsChanged) Storage.saveLessons(this.customLessons);
    if(overridesChanged) Storage.saveOverrides(this.overrides);
    if(deletedChanged) Storage.saveDeletedLessons(Array.from(this.deletedLessons));
    this.renderSidebar();
    return result;
  },
  importLessonsSync(list, conflictMode = 'skip'){
    // Non-interactive path for Pomoudying.importData(): conflicts follow the
    // caller's rule ('skip' by default) and identical ids are always skipped.
    const mode = conflictMode === 'update' || conflictMode === 'new' ? conflictMode : 'skip';
    const result = { added:0, updated:0, versions:0, identical:0, skipped:0, restored:0, invalid:0, conflicts:0 };
    let lessonsChanged = false, overridesChanged = false, deletedChanged = false;
    for(const raw of list){
      const incoming = normalizeImportedLesson(raw);
      if(!incoming){ result.invalid++; continue; }
      const existing = this.findLessonEntry(incoming.id);
      if(!existing){
        this.addImportedLesson(incoming, null, false);
        result.added++;
        lessonsChanged = true;
        if(this.deletedLessons.delete(incoming.id)) deletedChanged = true;
        continue;
      }
      const comparison = compareImportedLesson(existing.lesson, existing.courseTitle, incoming);
      if(comparison.same){
        if(this.deletedLessons.delete(existing.lesson.id)){ result.restored++; deletedChanged = true; }
        else result.identical++;
        continue;
      }
      result.conflicts++;
      if(mode === 'update'){
        this.applyImportedUpdate(existing, incoming);
        result.updated++;
        lessonsChanged = overridesChanged = true;
      } else if(mode === 'new'){
        this.addImportedLesson(incoming, existing, true);
        result.versions++;
        lessonsChanged = true;
      } else {
        result.skipped++;
        continue;
      }
      if(this.deletedLessons.delete(incoming.id)) deletedChanged = true;
    }
    if(lessonsChanged) Storage.saveLessons(this.customLessons);
    if(overridesChanged) Storage.saveOverrides(this.overrides);
    if(deletedChanged) Storage.saveDeletedLessons(Array.from(this.deletedLessons));
    this.renderSidebar();
    return result;
  },
  addImportedLesson(incoming, existing, asNewVersion){
    const base = existing ? existing.lesson : null;
    const lesson = {
      id: asNewVersion ? uid('custom') : incoming.id,
      title: incoming.title,
      course: incoming.course || (base ? (base.course || existing.courseTitle) : 'My Lessons'),
      ...(incoming.courseId ? { courseId:incoming.courseId } : base && normalizeCourseId(base.courseId) ? { courseId:base.courseId } : {}),
      text: incoming.text,
      targetWPM: incoming.targetWPM !== null ? incoming.targetWPM
        : (base && base.targetWPM != null ? base.targetWPM : 30),
      targetAccuracy: incoming.targetAccuracy !== null ? incoming.targetAccuracy
        : (base && base.targetAccuracy != null ? base.targetAccuracy : 95),
      ...(incoming.order !== null ? { order:incoming.order } : {}),
      ...(incoming.courseOrder !== null ? { courseOrder:incoming.courseOrder } : {}),
      custom: true
    };
    if(incoming.objectives) lesson.objectives = incoming.objectives;
    if(incoming.topics) lesson.topics = incoming.topics;
    this.customLessons.push(lesson);
    this.trackSessionLessonChange(lesson.id);
    return lesson;
  },
  applyImportedUpdate(entry, incoming){
    if(entry.kind === 'custom'){
      // Update the copy the canonical list is actually showing (the last one with
      // this id); any older duplicate stays in history but no longer renders.
      const target = this.customLessons.slice().reverse().find(l => l.id === entry.lesson.id);
      if(!target) return;
      target.title = incoming.title;
      target.text = incoming.text;
      if(incoming.course && incoming.course !== (target.course || entry.courseTitle)){
        const destinationCourse = this.getAllCourses().find(course => courseKey(course.title) === courseKey(incoming.course));
        target.course = incoming.course;
        target.courseId = incoming.courseId || destinationCourse?.courseId || courseKey(incoming.course);
      }
      if(incoming.courseId) target.courseId = incoming.courseId;
      if(incoming.order !== null) target.order = incoming.order;
      if(incoming.courseOrder !== null) target.courseOrder = incoming.courseOrder;
      if(incoming.targetWPM !== null) target.targetWPM = incoming.targetWPM;
      if(incoming.targetAccuracy !== null) target.targetAccuracy = incoming.targetAccuracy;
      if(incoming.objectives) target.objectives = incoming.objectives;
      if(incoming.topics) target.topics = incoming.topics;
      target.custom = true;
      return;
    }
    // Built-in / static-pack lessons are code- or git-managed, so importing over
    // them writes the same kind of override as an in-place edit: same id, stats
    // and marks stay attached, and the original remains one click away.
    const raw = entry.raw;
    const id = entry.lesson.id;
    const current = this.overrides[id];
    const ov = current == null ? {} : (typeof current === 'string' ? { text:current } : { ...current });
    const originalText = normalizeLessonText(String(raw.text || ''));
    if(incoming.text !== originalText) ov.text = incoming.text; else delete ov.text;
    if(incoming.title !== raw.title) ov.title = incoming.title; else delete ov.title;
    const originalCourse = raw.course || entry.sourceCourseTitle || 'My Lessons';
    if(incoming.course){
      if(incoming.course !== originalCourse) ov.course = incoming.course; else delete ov.course;
      if(incoming.course !== entry.courseTitle && !incoming.courseId){
        const destinationCourse = this.getAllCourses().find(course => courseKey(course.title) === courseKey(incoming.course));
        ov.courseId = destinationCourse?.courseId || courseKey(incoming.course);
      }
    } else if(ov.course === originalCourse){
      delete ov.course;
    }
    const originalCourseId = normalizeCourseId(raw.courseId) || entry.sourceCourseId || courseKey(originalCourse);
    if(incoming.courseId){
      if(incoming.courseId !== originalCourseId) ov.courseId = incoming.courseId; else delete ov.courseId;
    }
    const originalWpm = raw.targetWPM != null ? raw.targetWPM : 30;
    if(incoming.targetWPM !== null){
      if(incoming.targetWPM !== originalWpm) ov.targetWPM = incoming.targetWPM; else delete ov.targetWPM;
    }
    const originalAcc = raw.targetAccuracy != null ? raw.targetAccuracy : 95;
    if(incoming.targetAccuracy !== null){
      if(incoming.targetAccuracy !== originalAcc) ov.targetAccuracy = incoming.targetAccuracy; else delete ov.targetAccuracy;
    }
    if(incoming.order !== null){
      if(incoming.order !== (raw.order ?? null)) ov.order = incoming.order; else delete ov.order;
    }
    if(incoming.courseOrder !== null){
      if(incoming.courseOrder !== (raw.courseOrder ?? null)) ov.courseOrder = incoming.courseOrder;
      else delete ov.courseOrder;
    }
    if(Object.keys(ov).length) this.overrides[id] = ov; else delete this.overrides[id];
  },

  /* ----- import conflict dialog ----- */
  promptImportConflict(info){
    return new Promise(resolve => {
      this.importConflict = { info, resolve, previousFocus: document.activeElement };
      this.renderImportConflict(info);
      this.dom.importConflictApplyAll.checked = false;
      this.dom.importConflictScrim.classList.add('open');
      setTimeout(() => {
        if(this.importConflict) this.dom.importConflictUpdate.focus();
      }, 40);
    });
  },
  finishImportConflict(action){
    const pending = this.importConflict;
    if(!pending) return;
    const applyAll = this.dom.importConflictApplyAll.checked;
    const choice = action === 'update' || action === 'new' ? action : 'skip';
    this.importConflict = null;
    this.dom.importConflictScrim.classList.remove('open');
    this.dom.importConflictBody.innerHTML = '';
    if(pending.previousFocus && typeof pending.previousFocus.focus === 'function'){
      try{ pending.previousFocus.focus(); }catch(e){ /* the element may be gone */ }
    }
    pending.resolve({ action:choice, applyAll });
  },
  renderImportConflict({ incoming, existing, comparison }){
    const d = this.dom;
    const existingChars = normalizeLessonText(String(existing.lesson.text || '')).length;
    const incomingChars = incoming.text.length;
    d.importConflictIntro.textContent =
      `The file contains "${incoming.title}" (id: ${incoming.id}), but that id already belongs to ` +
      `"${existing.lesson.title}" in ${existing.courseTitle}. Choose what to do with the incoming version.`;

    const body = d.importConflictBody;
    body.innerHTML = '';

    const counts = document.createElement('div');
    counts.className = 'conflict-counts';
    const card = (label, title, chars, className) => {
      const box = document.createElement('div');
      box.className = `conflict-count ${className || ''}`.trim();
      const l = document.createElement('span');
      l.className = 'conflict-count-label';
      l.textContent = label;
      const t = document.createElement('span');
      t.className = 'conflict-count-title';
      t.textContent = title;
      const m = document.createElement('span');
      m.className = 'conflict-count-meta';
      m.textContent = `${chars.toLocaleString()} chars`;
      box.append(l, t, m);
      return box;
    };
    counts.append(
      card('Existing', existing.lesson.title, existingChars),
      Object.assign(document.createElement('span'), { className:'conflict-arrow', textContent:'→' }),
      card('Incoming', incoming.title, incomingChars, 'incoming')
    );
    body.appendChild(counts);

    const fields = document.createElement('div');
    fields.className = 'conflict-fields';
    comparison.changes.forEach(change => {
      const row = document.createElement('div');
      row.className = 'conflict-field';
      const label = document.createElement('span');
      label.className = 'conflict-field-label';
      label.textContent = change.field;
      const values = document.createElement('span');
      values.className = 'conflict-field-values';
      if(change.kind === 'text'){
        values.textContent =
          `${change.beforeChars.toLocaleString()} → ${change.afterChars.toLocaleString()} chars ` +
          `(${signed(change.deltaChars)}); ${signed(change.afterWords - change.beforeWords)} words; ` +
          `first change at character ${change.firstChange + 1}`;
      } else {
        const before = document.createElement('b');
        before.textContent = change.before || '(none)';
        values.append(before, document.createTextNode(' → '));
        const after = document.createElement('b');
        after.textContent = change.after || '(none)';
        values.append(after);
      }
      this.trackSessionLessonChange(entry.lesson.id);
      row.append(label, values);
      fields.appendChild(row);
    });
    body.appendChild(fields);

    const textChange = comparison.changes.find(c => c.kind === 'text');
    if(textChange){
      const diff = document.createElement('div');
      diff.className = 'conflict-diff';
      const head = document.createElement('div');
      head.className = 'conflict-diff-head';
      head.textContent = textChange.firstChange >= normalizeLessonText(String(existing.lesson.text || '')).length
        ? 'Text is added at the end'
        : textChange.firstChange === 0
          ? 'Text changes from the start'
          : `First change at character ${textChange.firstChange + 1}`;
      diff.appendChild(head);
      const chunk = (kind, labelText, text) => {
        if(!text) return;
        const row = document.createElement('div');
        row.className = `conflict-chunk ${kind}`;
        const label = document.createElement('span');
        label.className = 'conflict-chunk-label';
        label.textContent = labelText;
        const code = document.createElement('code');
        code.textContent = clampExcerpt(text, 320);
        row.append(label, code);
        diff.appendChild(row);
      };
      chunk('removed', 'Existing', textChange.removed);
      chunk('added', 'Incoming', textChange.added);
      body.appendChild(diff);
    }
  },

  /* ----- drawer ----- */
  openDrawer(){ this.dom.drawer.classList.add('open'); this.dom.drawerScrim.classList.add('open'); },
  closeDrawer(){ this.dom.drawer.classList.remove('open'); this.dom.drawerScrim.classList.remove('open'); },
  toggleShortcuts(){
    this.shortcutsCollapsed = !this.shortcutsCollapsed;
    this.savePref('shortcutsCollapsed', this.shortcutsCollapsed);
    this.applyShortcutCollapsed();
  },
  toggleCourse(title){
    const key = courseKey(title);
    if(!key) return;
    if(this.dom.courseSearch.value.trim()){
      if(this.searchCollapsedCourses.has(key)) this.searchCollapsedCourses.delete(key);
      else this.searchCollapsedCourses.add(key);
      this.applyCourseSearch();
      return;
    }
    if(this.collapsedCourses.has(key)) this.collapsedCourses.delete(key);
    else this.collapsedCourses.add(key);
    this.savePref('collapsedCourses', Array.from(this.collapsedCourses));
    this.syncCourseCollapse(title);
  },
  syncCourseCollapse(title){
    const key = courseKey(title);
    const collapsed = this.collapsedCourses.has(key);
    this.dom.courseList.querySelectorAll('.course-group').forEach(group => {
      if(courseKey(group.dataset.courseDrag) !== key) return;
      group.classList.toggle('collapsed', collapsed);
      const lessons = group.querySelector('.course-lessons');
      const toggle = group.querySelector('.course-toggle');
      if(lessons){
        lessons.setAttribute('aria-hidden', String(collapsed));
        lessons.inert = collapsed;
      }
      if(toggle){
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${title}`);
        toggle.title = `${collapsed ? 'Expand' : 'Collapse'} ${title}`;
      }
    });
  },
  applyShortcutCollapsed(){
    const d = this.dom;
    if(!d.drawer) return;
    const collapsed = this.shortcutsCollapsed;
    d.drawer.classList.toggle('shortcuts-collapsed', collapsed);
    d.shortcutToggle.setAttribute('aria-expanded', String(!collapsed));
    d.shortcutToggle.setAttribute('aria-label', collapsed ? 'Expand shortcuts' : 'Collapse shortcuts');
    d.shortcutToggle.title = collapsed ? 'Expand shortcuts' : 'Collapse shortcuts';
  },

  /* ----- theme / sound / keyboard toggle ----- */
  applyTheme(){
    const theme = this.grayscaleTheme ? 'gray' : this.baseTheme;
    if(theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = theme;
    this.dom.themeBtn.classList.toggle('is-gray', this.grayscaleTheme);
    this.dom.themeBtn.setAttribute('aria-pressed', String(this.grayscaleTheme));
    this.dom.themeBtn.title = this.grayscaleTheme ? 'Turn grayscale theme off' : 'Turn grayscale theme on';
  },
  setTheme(theme, persist=true){
    if(theme === 'gray') this.grayscaleTheme = true;
    else {
      this.baseTheme = theme === 'light' || theme === 'dark' ? theme : 'system';
      this.grayscaleTheme = false;
    }
    this.applyTheme();
    if(persist){
      this.savePref('theme', this.baseTheme);
      this.savePref('grayscaleTheme', this.grayscaleTheme);
    }
  },
  toggleTheme(){
    this.grayscaleTheme = !this.grayscaleTheme;
    this.applyTheme();
    this.savePref('grayscaleTheme', this.grayscaleTheme);
  },
  toggleSound(){
    this.sound.enabled = !this.sound.enabled;
    this.updateSoundButton();
    this.savePref('sound', this.sound.enabled);
  },
  setSoundEnabled(enabled){
    this.sound.enabled = enabled;
    this.updateSoundButton();
    this.savePref('sound', enabled);
  },
  setRadioPlaying(playing){
    if(window.parent !== window && window.location.origin !== 'null'){
      window.parent.postMessage({ type:'pomoudying:radio', action:playing ? 'on' : 'off' }, window.location.origin);
    }
    this.showPill('edit', playing ? 'Radio on' : 'Radio off', 1200);
  },
  updateSoundButton(){
    const muted = !this.sound.enabled;
    const action = muted ? 'Unmute stroke sounds' : 'Mute stroke sounds';
    this.dom.soundBtn.classList.toggle('is-muted', muted);
    this.dom.soundBtn.setAttribute('aria-pressed', String(this.sound.enabled));
    this.dom.soundBtn.setAttribute('aria-label', 'Stroke sounds');
    this.dom.soundBtn.title = action;
  },
  flashSoundKey(){
    if(!this.sound.enabled) return;
    const button = this.dom.soundBtn;
    button.classList.remove('is-pressed');
    void button.offsetWidth;
    button.classList.add('is-pressed');
    window.clearTimeout(this.soundKeyAnimationTimer);
    this.soundKeyAnimationTimer = window.setTimeout(() => button.classList.remove('is-pressed'), 160);
  },
  toggleKeyboard(){
    this.keyboardHidden = !this.keyboardHidden;
    this.applyKeyboardCollapsed();
    this.savePref('keyboardHidden', this.keyboardHidden);
  },
  applyKeyboardCollapsed(){
    const collapsed = this.keyboardHidden;
    this.dom.stageWrap.classList.toggle('keyboard-collapsed', collapsed);
    this.dom.keyboardToggleBtn.textContent = collapsed ? 'Show keyboard' : 'Hide keyboard';
    this.dom.keyboardToggleBtn.setAttribute('aria-expanded', String(!collapsed));
  },
  savePref(key, value){
    const prefs = Storage.loadPrefs();
    prefs[key] = value;
    Storage.savePrefs(prefs);
  },
  toggleEscapeCommands(){
    this.escapeCommands = !this.escapeCommands;
    this.savePref('escapeCommands', this.escapeCommands);
    this.updateEscapeSwitch();
    if(!this.escapeCommands) this.clearCommandBuffer();
  },
  updateEscapeSwitch(){
    const button = this.dom.escapeSwitch;
    button.setAttribute('aria-checked', String(this.escapeCommands));
    button.title = this.escapeCommands
      ? 'Escape controls Pomoudying commands; turn off to leave Escape to the browser'
      : 'Escape is left to the browser; turn on to use Pomoudying commands';
  },

  /* ----- wiring ----- */
  wireEvents(){
    const d = this.dom;

    window.addEventListener('storage', (e) => {
      if(e.key === Storage.STATS_KEY) this.updateGlobalStats();
    });
    d.menuBtn.addEventListener('click', () => this.openDrawer());
    d.resetLocalDataBtn.addEventListener('click', () => this.resetLocalData());
    d.resetLocalDataToolBtn.addEventListener('click', () => this.resetLocalData());
    d.courseSearch.addEventListener('input', () => this.applyCourseSearch());
    d.badgeChallengeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.setBadgeChallenge(d.badgeChallengeCharacters.value);
    });
    d.escapeSwitch.addEventListener('click', () => this.toggleEscapeCommands());
    d.shortcutToggle.addEventListener('click', () => this.toggleShortcuts());
    d.drawerCloseBtn.addEventListener('click', () => this.closeDrawer());
    d.drawerScrim.addEventListener('click', () => this.closeDrawer());

    d.courseList.addEventListener('change', (e) => {
      const box = e.target.closest('.lesson-export');
      if(!box) return;
      if(box.checked) this.exportSelection.add(box.dataset.exportId);
      else this.exportSelection.delete(box.dataset.exportId);
      this.updateExportButton();
    });
    d.courseList.addEventListener('dragstart', (e) => {
      const lesson = e.target.closest('.lesson-item');
      const course = e.target.closest('.course-group');
      if(lesson){
        this._drag = { type:'lesson', id:lesson.dataset.id };
        lesson.classList.add('dragging');
      }else if(course){
        this._drag = { type:'course', title:course.dataset.courseDrag };
        course.classList.add('dragging');
      }
      if(this._drag && e.dataTransfer){
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', this._drag.id || this._drag.title);
      }
    });
    d.courseList.addEventListener('dragover', (e) => {
      if(!this._drag) return;
      e.preventDefault();
      const target = e.target.closest('.lesson-item, .course-group');
      if(target) target.classList.add('drag-over');
    });
    d.courseList.addEventListener('dragleave', (e) => {
      const target = e.target.closest('.lesson-item, .course-group');
      if(target && !target.contains(e.relatedTarget)) target.classList.remove('drag-over');
    });
    d.courseList.addEventListener('drop', (e) => this.handleSidebarDrop(e));
    d.courseList.addEventListener('dragend', () => {
      this._drag = null;
      d.courseList.querySelectorAll('.dragging,.drag-over').forEach(el => el.classList.remove('dragging', 'drag-over'));
    });
    d.courseList.addEventListener('click', (e) => {
      if(e.target.closest('.lesson-export')){ e.stopPropagation(); return; }
      const lessonIdCopy = e.target.closest('.lesson-id-copy');
      if(lessonIdCopy){ e.preventDefault(); e.stopPropagation(); this.copyLessonId(lessonIdCopy.dataset.lessonId); return; }
      const courseIdButton = e.target.closest('.course-id-copy');
      if(courseIdButton){ e.stopPropagation(); this.copyCourseId(courseIdButton.dataset.courseTitle); return; }
      const courseToggle = e.target.closest('.course-toggle');
      if(courseToggle){ e.stopPropagation(); this.toggleCourse(courseToggle.dataset.courseToggle); return; }
      const courseHead = e.target.closest('.course-head');
      if(courseHead && !e.target.closest('button')){ this.toggleCourse(courseHead.dataset.courseToggle); return; }
      const menuTrigger = e.target.closest('.lesson-menu-trigger, .course-menu-trigger');
      if(menuTrigger){
        e.stopPropagation();
        const menu = menuTrigger.closest('.lesson-menu, .course-menu');
        if(menu.classList.contains('open')){
          this.closeLessonMenu(menu);
        }else{
          this.closeOpenLessonMenus();
          const menuList = menu.querySelector('.lesson-menu-list, .course-menu-list');
          document.body.appendChild(menuList);
          menuList.classList.add('open');
          menu.classList.add('open');
          menuList.style.left = '0px';
          menuList.style.top = '0px';
          if(typeof menuList.showPopover === 'function') menuList.showPopover();
          this.positionLessonMenu(menuList, menuTrigger);
        }
        return;
      }
      const item = e.target.closest('.lesson-item');
      if(item){
        const found = this.findLesson(item.dataset.id);
        if(found){ this.loadLesson(found.lesson, found.courseTitle); this.closeDrawer(); }
      }
    });
    d.courseList.addEventListener('keydown', (e) => {
      const lessonIdCopy = e.target.closest('.lesson-id-copy');
      if(lessonIdCopy && (e.key === 'Enter' || e.key === ' ')){
        e.preventDefault();
        lessonIdCopy.click();
        return;
      }
      const trigger = e.target.closest('.lesson-menu-trigger');
      if(trigger && (e.key === 'Enter' || e.key === ' ')){
        e.preventDefault();
        trigger.click();
      }
    });
    document.addEventListener('click', (e) => {
      const menuAction = e.target.closest('.lesson-menu-action, .course-menu-action');
      if(menuAction){
        e.stopPropagation();
        const menuList = menuAction.closest('.lesson-menu-list');
        const courseMenuList = menuAction.closest('.course-menu-list');
        if(courseMenuList){
          const title = courseMenuList.dataset.courseTitle;
          this.closeOpenLessonMenus();
          if(menuAction.dataset.action === 'select-course') this.toggleCourseSelection(title);
          else if(menuAction.dataset.action === 'new-course-lesson') this.openModal({ course:title });
          else if(menuAction.dataset.action === 'edit-course-id') this.editCourseId(title);
          else if(menuAction.dataset.action === 'generate-course-id') this.generateAndSaveCourseId(title);
          else if(menuAction.dataset.action === 'rename-course') this.renameCourse(title);
          else if(menuAction.dataset.action === 'delete-course') this.deleteCourse(title);
          return;
        }
        const menu = Array.from(this.dom.courseList.querySelectorAll('.lesson-menu'))
          .find(item => item.dataset.menuId === menuList.dataset.menuId);
        if(!menu) return;
        const id = menu.dataset.menuId;
        this.closeLessonMenu(menu);
        if(menuAction.dataset.action === 'rename') this.renameLesson(id);
        else if(menuAction.dataset.action === 'duplicate') this.duplicateLesson(id);
        else if(menuAction.dataset.action === 'edit-id') this.editLessonId(id);
        else if(menuAction.dataset.action === 'generate-id') this.generateAndSaveLessonId(id);
        else if(menuAction.dataset.action === 'assign-course') this.assignLessonCourse(id);
        else if(menuAction.dataset.action === 'set-order') this.setLessonOrder(id);
        else if(menuAction.dataset.action === 'restore') this.restoreLesson(id);
        else if(menuAction.dataset.action === 'delete') this.deleteLesson(id);
        return;
      }
      if(e.target.closest('.lesson-menu, .lesson-menu-list')) return;
      this.closeOpenLessonMenus();
    });

    d.newLessonBtn.addEventListener('click', () => this.openModal());
    d.exportStatsBtn.addEventListener('click', () => this.exportStats());
    d.exportAllStatsBtn.addEventListener('click', () => this.exportAllStats());
    d.exportSessionLessonsBtn.addEventListener('click', () => this.exportLessonScope('session'));
    d.lessonExportJsonBtn.addEventListener('click', () => this.setLessonExportFormat('json'));
    d.lessonExportMarkdownBtn.addEventListener('click', () => this.setLessonExportFormat('markdown'));
    d.communityDashboardBtn.addEventListener('click', () => this.openCommunityDashboard());
    d.communityDashboardClose.addEventListener('click', () => d.communityDashboard.close());
    d.communityDashboard.addEventListener('click', e => {
      const rankButton = e.target.closest('[data-rank-by]');
      if(rankButton){
        this.communityLeaderboardMetric = rankButton.dataset.rankBy;
        this.renderCommunityLeaderboard();
        return;
      }
      if(e.target === d.communityDashboard) d.communityDashboard.close();
    });
    d.importOtherStatsBtn.addEventListener('click', () => d.importOtherStatsFileInput.click());
    d.importOtherStatsFileInput.addEventListener('change', () => {
      const file = d.importOtherStatsFileInput.files[0];
      if(file) this.importOtherUserStatsFromFile(file);
      d.importOtherStatsFileInput.value = '';
    });
    d.exportLessonsBtn.addEventListener('click', () => this.exportLessonScope('selected'));
    d.exportAllLessonsBtn.addEventListener('click', () => this.exportLessonScope('all'));
    d.exportFreshCoursesBtn.addEventListener('click', () => this.exportAllCoursesWithFreshIds());
    d.selectAllLessonsBtn.addEventListener('click', () => this.toggleAllLessonSelection());
    d.importLessonsBtn.addEventListener('click', () => d.importFileInput.click());
    d.importFileInput.addEventListener('change', () => {
      const file = d.importFileInput.files[0];
      if(file) this.importLessonsFromFile(file);
      d.importFileInput.value = '';
    });
    d.importConflictSkip.addEventListener('click', () => this.finishImportConflict('skip'));
    d.importConflictNew.addEventListener('click', () => this.finishImportConflict('new'));
    d.importConflictUpdate.addEventListener('click', () => this.finishImportConflict('update'));
    d.importConflictScrim.addEventListener('click', (e) => {
      if(e.target === d.importConflictScrim) this.finishImportConflict('skip');
    });
    d.modalCloseBtn.addEventListener('click', () => this.closeModal());
    d.lfCancel.addEventListener('click', () => this.closeModal());
    d.modalScrim.addEventListener('click', (e) => { if(e.target === d.modalScrim) this.closeModal(); });
    d.lessonForm.addEventListener('submit', (e) => this.submitLessonForm(e));

    d.typeBtn.addEventListener('mousedown', (e) => e.preventDefault());
    d.restartBtn.addEventListener('mousedown', (e) => e.preventDefault());
    d.typeBtn.addEventListener('click', () => this.activateTyping());
    d.restartBtn.addEventListener('click', () => this.restart());
    d.copyLessonTextBtn.addEventListener('click', () => this.copyLessonText());
    d.userIdCopyBtn.addEventListener('click', () => this.copyUserId());
    d.userIdRegenerateBtn.addEventListener('click', () => this.regenerateUserId());
    d.soundBtn.addEventListener('click', () => this.toggleSound());
    d.themeBtn.addEventListener('click', () => this.toggleTheme());
    d.maskToggleBtn.addEventListener('click', () => this.toggleMasks());
    d.figuresToggleBtn.addEventListener('click', () => this.toggleFigures());
    d.mediaDeckPrev.addEventListener('mousedown', (e) => e.preventDefault());
    d.mediaDeckNext.addEventListener('mousedown', (e) => e.preventDefault());
    d.mediaDeckCollapse.addEventListener('mousedown', (e) => e.preventDefault());
    d.mediaDeck.addEventListener('mousedown', (e) => {
      if(!e.target.closest('button, video')) e.preventDefault(); // media controls must remain interactive
    });
    d.mediaDeckPrev.addEventListener('click', () => this.stepMediaSlide(-1));
    d.mediaDeckNext.addEventListener('click', () => this.stepMediaSlide(1));
    d.mediaDeckCollapse.addEventListener('click', () => this.toggleMediaDeckCollapsed());
    d.mediaDeckImage.addEventListener('load', () => {
      if(this.dom.mediaDeck.dataset.mediaType !== 'image') return;
      d.mediaDeckImage.hidden = false;
      d.mediaDeckFallback.hidden = true;
    });
    d.mediaDeckImage.addEventListener('error', () => {
      if(this.dom.mediaDeck.dataset.mediaType !== 'image') return;
      d.mediaDeckImage.hidden = true;
      d.mediaDeckFallback.hidden = false;
      d.mediaDeckFallback.textContent = 'This figure could not be loaded. Check its URL or replace it from Marks & masks.';
    });
    d.mediaDeckVideo.addEventListener('loadeddata', () => {
      if(this.dom.mediaDeck.dataset.mediaType !== 'video') return;
      d.mediaDeckVideo.hidden = false;
      d.mediaDeckFallback.hidden = true;
    });
    d.mediaDeckVideo.addEventListener('ended', () => {
      const slide = this.mediaDeckSlides[this.mediaDeckIndex];
      if(slide && slide.type === 'video' && slide.playback === 'playlist') this.stepMediaSlide(1);
    });
    d.mediaDeckVideo.addEventListener('error', () => {
      if(this.dom.mediaDeck.dataset.mediaType !== 'video') return;
      d.mediaDeckVideo.hidden = true;
      d.mediaDeckFallback.hidden = false;
      d.mediaDeckFallback.textContent = 'This video could not be loaded. Use a direct video file URL/path and check that the host allows playback.';
    });
    d.mediaCloseBtn.addEventListener('click', () => this.closeMediaEditor());
    d.mediaDone.addEventListener('click', () => this.closeMediaEditor());
    d.mediaScrim.addEventListener('click', (e) => { if(e.target === d.mediaScrim) this.closeMediaEditor(); });
    d.mediaForm.addEventListener('submit', (e) => this.submitMediaForm(e));
    d.mediaType.addEventListener('change', () => this.updateMediaFormType());
    d.mediaUrl.addEventListener('input', () => {
      if(this.mediaPendingSrc){
        this.mediaPendingSrc = '';
        d.mediaFile.value = '';
        this.updateMediaFormType();
      }
    });
    d.mediaFile.addEventListener('change', () => {
      const file = d.mediaFile.files[0];
      if(!file) return;
      if(d.mediaType.value === 'video'){
        d.mediaHint.textContent = 'Video uploads are not stored locally; paste a direct video file URL/path instead.';
        d.mediaFile.value = '';
        return;
      }
      if(!file.type.startsWith('image/')){
        d.mediaHint.textContent = 'Choose an image file (PNG, JPEG, GIF, WebP, SVG…).';
        d.mediaFile.value = '';
        return;
      }
      if(file.size > 1.5 * 1024 * 1024){
        d.mediaHint.textContent = 'That image is larger than 1.5 MB. Use a smaller file or paste an image URL.';
        d.mediaFile.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        this.mediaPendingSrc = String(reader.result);
        d.mediaUrl.value = '';
        d.mediaHint.textContent = `${file.name} selected (${Math.round(file.size / 1024)} KB). Add media to attach it.`;
      };
      reader.onerror = () => { d.mediaHint.textContent = 'That file could not be read.'; };
      reader.readAsDataURL(file);
    });
    d.mediaList.addEventListener('input', (e) => {
      const field = e.target.dataset.field;
      if(!field) return;
      const row = e.target.closest('.media-edit-item');
      const mark = this.mediaMark();
      if(!row || !mark) return;
      const item = (mark.media || []).find(x => x.id === row.dataset.mediaId);
      if(!item) return;
      item[field] = e.target.value.slice(0, 240);
      Storage.saveMarks(this.marks);
      this.syncMediaDeck();
    });
    d.mediaList.addEventListener('change', (e) => {
      if(e.target.dataset.field) this.renderMarks();
    });
    d.mediaList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-media-remove]');
      const mark = this.mediaMark();
      if(!btn || !mark || !Array.isArray(mark.media)) return;
      mark.media = mark.media.filter(x => x.id !== btn.dataset.mediaRemove);
      if(!mark.media.length) delete mark.media;
      this.dom.mediaHint.textContent = 'Media removed.';
      this.renderMediaEditor();
      this.saveMediaChanges();
    });
    d.marksOpenBtn.addEventListener('click', () => this.openMarks());
    d.marksCloseBtn.addEventListener('click', () => this.closeMarks());
    d.marksScrim.addEventListener('click', (e) => { if(e.target === d.marksScrim) this.closeMarks(); });
    d.marksPracticeBtn.addEventListener('click', () => this.practiceMarks());
    d.marksExportBtn.addEventListener('click', () => this.exportMarks());
    d.marksImportBtn.addEventListener('click', () => d.marksImportFileInput.click());
    d.marksImportFileInput.addEventListener('change', () => {
      const file = d.marksImportFileInput.files[0];
      if(file) this.importMarksFromFile(file);
      d.marksImportFileInput.value = '';
    });
    d.marksCopyBtn.addEventListener('click', async () => {
      const ok = await this.copyText(this.marks.map(m => m.text).join('\n'));
      d.marksCopyBtn.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(() => { d.marksCopyBtn.textContent = 'Copy all'; }, 1300);
    });
    d.marksList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]');
      if(!btn) return;
      const li = btn.closest('.mark-item');
      const m = li && this.marks.find(x => x.id === li.dataset.id);
      if(!m) return;
      if(btn.dataset.act === 'del'){ this.removeMark(m.id); return; }
      if(btn.dataset.act === 'media'){ this.openMediaEditor(m.id); return; }
      const ok = await this.copyText(m.text);
      btn.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
    });
    d.keyboardToggleBtn.addEventListener('click', () => this.toggleKeyboard());
    d.previousLessonBtn.addEventListener('click', () => this.navigateLesson(-1));
    d.nextLessonNavBtn.addEventListener('click', () => this.navigateLesson(1));
    d.previousMilestoneBtn.addEventListener('click', () => this.stepMilestone(-1));
    d.nextMilestoneBtn.addEventListener('click', () => this.stepMilestone(1));

    // Clicking the text/veil must not steal focus from the typing field (that would
    // read as "focus lost" and pause), so cancel the mousedown and let click() decide.
    d.textShell.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if(this.editing) this.onEditMouseDown(e); // click / shift-click / drag to place the caret and select
    });
    d.textShell.addEventListener('mousemove', (e) => { if(this.editing && this._drag) this.onEditMouseMove(e); });
    document.addEventListener('mouseup', () => { this._drag = null; });
    d.textShell.addEventListener('dblclick', (e) => { if(this.editing) this.onEditDblClick(e); });
    d.textShell.addEventListener('click', () => this.activate());

    d.captureInput.addEventListener('blur', () => this.onBlurInput());

    // Capture Escape before browser-level focus handling can consume it. Keep the
    // field's own handler responsible for inline editing and command-mode input.
    document.addEventListener('keydown', (e) => {
      if(e.key !== 'Escape' || (e.target === d.captureInput && (this.editing || this.commandMode))) return;
      this.onGlobalKeydown(e);
    }, true);
    // "Press any key" works from anywhere on the page, not just once the field has focus.
    document.addEventListener('keydown', (e) => {
      if(e.key !== 'Escape') this.onGlobalKeydown(e);
    });
    // Auto-pause: anything that takes the typist's attention off the practice area.
    // Resuming is always explicit (see pauseTyping) — returning never restarts the clock by itself.
    document.addEventListener('visibilitychange', () => { if(document.hidden) this.pauseTyping('hidden'); });
    window.addEventListener('blur', () => this.pauseTyping('window'));
    window.addEventListener('pagehide', () => this.pauseTyping('hidden'));
    window.addEventListener('pagehide', () => this.saveCursorPosition());
    // The shadow field's value is left in place (not cleared) and diffed against
    // engine.pos, which is the single source of truth for "how far typed". This
    // matters: if we cleared the field after every keystroke, pressing Backspace
    // would land on an already-empty field — browsers fire no 'input' event when
    // there's nothing to delete, so Backspace would silently do nothing. Diffing
    // also makes held-Backspace, Ctrl+Backspace (word delete), and selecting a
    // range of already-typed text and deleting it all behave correctly, since the
    // length delta — not the event count — drives how many chars we undo.
    d.captureInput.addEventListener('compositionstart', () => { this.composing = true; });
    d.captureInput.addEventListener('compositionend', () => {
      this.composing = false;
      this.syncFromInput(false);
      // Browsers disagree on whether the final input event lands before or after compositionend: settle once more.
      setTimeout(() => { if(!this.composing) this.syncFromInput(false); }, 0);
    });
    d.captureInput.addEventListener('input', (e) => this.syncFromInput(this.composing || e.isComposing));
    d.captureInput.addEventListener('keydown', (e) => {
      if(e.defaultPrevented) return;
      if(this.editing){ this.onEditKeydown(e); return; }
      if(this.commandMode){ this.handleCommandKeydown(e); return; }
      // Two inline shortcut families that work together, one per hand:
      //   Tab   = MARK  (keep it for the digest)
      //   Enter = MASK  (hide it next time: you type it from memory)
      // Plain key starts / ends a span; with Shift it marks the word you're on. Each family has its
      // own open span, so a mark and a mask can be open at the same time and end in either order.
      if((e.key === 'Enter' || e.key === 'Tab') &&
         (this.state === 'running' || this.state === 'ready') &&
         !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey){
        e.preventDefault();
        this.dom.captureInput.value = this.shadowValue + (e.key === 'Enter' ? '\n' : '\t');
        this.syncFromInput(false);
      }
    });
    d.captureInput.addEventListener('paste', (e) => { if(!this.editing) e.preventDefault(); }); // no pasting your way through a lesson — but editing the lesson is fine
    // While editing, mirror the hidden field's caret + selection onto the visible text.
    ['keyup', 'select', 'mouseup'].forEach(t => d.captureInput.addEventListener(t, () => { if(this.editing) this.scheduleEditRender(); }));
    document.addEventListener('selectionchange', () => { if(this.editing && document.activeElement === d.captureInput) this.renderEdit(); });

    d.retryBtn.addEventListener('click', () => this.restart());
    d.closeCompleteBtn.addEventListener('click', () => this.hideCompletion());
    d.nextLessonBtn.addEventListener('click', () => this.navigateLesson(1));
    d.exportCompletedLessonBtn.addEventListener('click', () => this.exportCompletedLessonStats());

  }
};

document.addEventListener('DOMContentLoaded', () => App.init());

/* =========================================================================
   PUBLIC API — window.Pomoudying
   ---------------------------------------------------------------------
   Use this surface to feed your own content and hook your own gamification
   logic in without touching the internals above.

     Pomoudying.addLesson({
       title: 'My Drill', course: 'My Lessons', text: '...',
       targetWPM: 40, targetAccuracy: 96,
       objectives: [{ type:'minWpm', value:40, label:'Reach 40 wpm' }] // optional
     })
     Pomoudying.loadLesson(lessonId)
     Pomoudying.courses()                 // -> [{ title, lessons:[...] }]
     Pomoudying.getState()                // -> { lessonId, state, stats }
     Pomoudying.getGlobalStats()          // -> { lessons, runs, avgWpm, avgAccuracy, ... }
     Pomoudying.getBadges()               // -> earned and in-progress badge list
     Pomoudying.exportStats()             // -> detailed local stats export JSON
     Pomoudying.exportAllStats()          // -> merged archive of local and loaded profiles
     Pomoudying.importOtherUserStats(json) // -> store one user's stats separately
     Pomoudying.getOtherUserStats()        // -> imported users' stats snapshots
     Pomoudying.on('checkpoint', fn)      // events: start, keystroke, error,
     Pomoudying.off('checkpoint', fn)     //   wordComplete, checkpoint, lessonLoaded,
                                             //   lessonComplete, lessonAdded, lessonEdited,
                                             //   ready, paused, resumed, markAdded, markRemoved
     Pomoudying.setSoundEnabled(bool)
     Pomoudying.setTheme('light'|'dark'|'gray'|'system')
     Pomoudying.exportData() / importData(json, { conflicts:'skip'|'update'|'new' })
   ========================================================================= */
window.Pomoudying = {
  addLesson(lesson){
    const source = lesson && typeof lesson === 'object' ? lesson : {};
    const title = String(source.title || '').trim();
    const text = normalizeLessonText(String(source.text || ''));
    if(!title || !text) throw new Error('addLesson requires a title and text');
    let id = source.id || uid('custom');
    const existing = App.findLessonEntry(id);
    if(existing){
      const incoming = normalizeImportedLesson({ ...source, id, title, text });
      const comparison = compareImportedLesson(existing.lesson, existing.courseTitle, incoming);
      if(comparison.same) return existing.lesson.id; // already saved: no duplicate row
      id = uid('custom'); // same id, different content: keep both under a fresh id
      console.info(`Pomoudying: lesson id "${source.id}" already exists with different content; adding the new lesson as "${id}".`);
    }
    const wpm = optionalInt(source.targetWPM, 5, 200);
    const acc = optionalInt(source.targetAccuracy, 50, 100);
    const full = {
      id,
      title,
      course: source.course || 'My Lessons',
      ...(normalizeCourseId(source.courseId) ? { courseId:normalizeCourseId(source.courseId) } : {}),
      text,
      targetWPM: wpm !== null ? wpm : 30,
      targetAccuracy: acc !== null ? acc : 95,
      objectives: source.objectives,
      topics: source.topics,
      ...(optionalOrder(source.order) !== null ? { order:optionalOrder(source.order) } : {}),
      ...(optionalOrder(source.courseOrder) !== null ? { courseOrder:optionalOrder(source.courseOrder) } : {}),
      custom: true
    };
    App.customLessons.push(full);
    App.trackSessionLessonChange(full.id);
    Storage.saveLessons(App.customLessons);
    App.renderSidebar();
    App.bus.dispatchEvent(new CustomEvent('lessonAdded', { detail:{ lessonId:full.id } }));
    return full.id;
  },
  loadLesson(lessonId){
    const found = App.findLesson(lessonId);
    if(found) App.loadLesson(found.lesson, found.courseTitle);
  },
  courses(){ return App.getAllCourses(); },
  marks(){
    return App.marks.map(m => ({
      ...m,
      ...(Array.isArray(m.media) ? { media:m.media.map(item => ({ ...item })) } : {})
    }));
  },
  getState(){
    return {
      lessonId: App.currentLesson ? App.currentLesson.id : null,
      state: App.state,
      pauseReason: App.pauseReason,
      stats: App.engine ? App.engine.getStats() : null
    };
  },
  getGlobalStats(){ return collectGlobalStats(Storage.loadStats()); },
  getBadges(){ return badgeStatuses(App.achievements || Storage.loadBadges()); },
  exportStats(){ return JSON.stringify(App.buildStatsExport(), null, 2); },
  exportAllStats(){ return JSON.stringify(App.buildStatsArchive(), null, 2); },
  importOtherUserStats(json){ return App.importOtherUserStats(json); },
  getOtherUserStats(){ return JSON.parse(JSON.stringify(Storage.loadOtherUserStats())); },
  on(evt, fn){ App.bus.addEventListener(evt, fn); },
  off(evt, fn){ App.bus.removeEventListener(evt, fn); },
  setSoundEnabled(v){
    App.setSoundEnabled(!!v);
  },
  setTheme(t){ App.setTheme(t); },
  exportData(){
    return JSON.stringify({ lessons: App.customLessons, stats: Storage.loadStats(), badges:App.achievements || Storage.loadBadges(), marks: App.marks, overrides: App.overrides, lessonIdAliases:App.lessonIdAliases, deletedLessons:Array.from(App.deletedLessons) }, null, 2);
  },
  importData(json, options = {}){
    try{
      const data = typeof json === 'string' ? JSON.parse(json) : json;
      const conflictMode = options && typeof options === 'object' ? options.conflicts : undefined;
      if(data.lessonIdAliases) App.importLessonIdAliases(data.lessonIdAliases, Array.isArray(data.lessons) ? data.lessons.map(lesson => lesson && lesson.id) : []);
      if(Array.isArray(data.deletedLessons)){
        data.deletedLessons.forEach(id => { if(typeof id === 'string' && id) App.deletedLessons.add(id); });
        Storage.saveDeletedLessons(Array.from(App.deletedLessons));
      }
      if(Array.isArray(data.lessons)){
        // Same id + identical content is always skipped. A differing id follows
        // options.conflicts: 'skip' (default), 'update', or 'new' (second version).
        const result = App.importLessonsSync(data.lessons, conflictMode);
        if(result.conflicts){
          console.info(`Pomoudying: importData resolved ${plural(result.conflicts, 'conflict')} using "${conflictMode || 'skip'}".`);
        }
      }
      if(data.stats){
        const merged = Object.assign({}, Storage.loadStats(), data.stats);
        Storage.saveStats(merged);
        App.updateGlobalStats();
      }
      if(isRecord(data.badges)){
        App.achievements = mergeBadgeProgress(App.achievements || Storage.loadBadges(), data.badges);
        Storage.saveBadges(App.achievements);
        App.dom.badgeChallengeCharacters.value = App.achievements.challengeCharacters;
        App.updateBadgeShelf();
      }
      if(Array.isArray(data.marks)) App.importMarks(data.marks);
      if(data.overrides) App.importOverrides(data.overrides);
      App.renderSidebar();
      return true;
    }catch(e){
      console.warn('Pomoudying: importData failed', e);
      return false;
    }
  }
};

// Keep integrations written for the previous names working after the rename.
window.Studyping = window.Pomoudying;
window.TypingStudio = window.Pomoudying;

if(typeof module === 'object' && module.exports){
  module.exports = { TypingEngine, strokeQuality, normalizeStrokeReports, mergeStrokeReports, buildCommunityStrokeInsights };
}

})();
