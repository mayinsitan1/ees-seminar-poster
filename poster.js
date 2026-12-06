export const PAGE = { width: 600, height: 600 * Math.SQRT2 };
const A1_MM = [594, 841];

const FOOTER_TOP = 692;
const themes = {
  Alpha: { header: '#7b6b3d', divider: '#a99249', paper: '#fcfaf5', footer: '#fcfaf5', ink: '#181815', footInk: '#2c2922', seal: '#852824' },
  Beta: { header: '#36546b', divider: '#ebf5f6', paper: '#9ac0d4', footer: '#3b5679', ink: '#172938', footInk: '#eaf8fa', seal: '#8a3c25' },
};
const MARGIN = 21;
const BODY_WIDTH = PAGE.width - 2 * MARGIN;
const ORIGINAL_APPROVAL = 'ees-approval-original.pdf';
const invalidStart = /^[，。；：！？）】》〉、…％”’,.!?;:%)]$/u;
const invalidEnd = /^[（【《〈“‘(\[]$/u;
const words = /[\x21-\x7eÀ-ɏ]+| +|[^]/gu;
const alphabet = [...'零一二三四五六七八九'];

export function issueNumber(value) {
  const digits = String(value).split('').map(Number);
  const units = ['', '十', '百', '千'];
  let result = '';
  let zero = false;
  for (const [i, digit] of digits.entries()) {
    if (digit === 0) {
      zero = result.length > 0;
      continue;
    }
    if (zero) result += '零';
    zero = false;
    const power = digits.length - 1 - i;
    if (!(digit === 1 && power === 1 && i === 0)) result += alphabet[digit];
    result += units[power];
  }
  return result;
}

export function wrap(value, size, width, measure) {
  const lines = [];
  for (const paragraph of value.split('\n')) {
    const tokens = (paragraph.match(words) || []).flatMap(word =>
      measure(word, size) <= width ? [word] : Array.from(word));
    let line = '';
    while (tokens.length) {
      const next = tokens.shift();
      if (!line && next === ' ') continue;
      if (line && measure(line + next, size) > width) {
        const prior = line.trimEnd();
        const last = Array.from(prior).pop();
        if (invalidStart.test(next) || invalidEnd.test(last)) {
          const trailingWord = !invalidEnd.test(last) && prior.match(/[\x21-\x7eÀ-ɏ]+$/u)?.[0];
          const tail = trailingWord || last;
          if (prior.length > tail.length && measure(tail + next, size) <= width) {
            tokens.unshift(tail, next);
            lines.push(prior.slice(0, -tail.length).trimEnd());
            line = '';
            continue;
          }
        }
        lines.push(line.trimEnd());
        line = next.trimStart();
      } else {
        line += next;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function paragraphLayout(value, width, size, lineHeight, paragraphGap, measure) {
  const lines = [];
  let y = size;
  for (const paragraph of value.split(/\r?\n/u).map(part => part.trim()).filter(Boolean)) {
    if (lines.length) y += paragraphGap;
    const wrapped = wrap(paragraph, size, width, measure);
    for (const [index, line] of wrapped.entries()) {
      const justifyWidth = index < wrapped.length - 1 && Array.from(line).length > 1 ? width : undefined;
      lines.push({ line, offset: y, justifyWidth });
      y += lineHeight;
    }
  }
  const lastLine = lines[lines.length - 1];
  return { size, lines, height: lastLine ? lastLine.offset + size * .27 : 0 };
}

function posterBody(data, available, measure) {
  const byText = new Map();
  const cachedMeasure = (value, size) => {
    if (!byText.has(value)) byText.set(value, measure(value, 1));
    return byText.get(value) * size;
  };
  const hasIntro = !!(data.photo || data.bio);
  const hasAbstract = !!data.abstract;
  const paired = !!(data.photo && data.bio);
  const bioText = data.bio || '';
  const abstractText = data.abstract || '';
  function plan(scale, portraitWidth, bioContent = bioText, abstractContent = abstractText) {
    const bioX = data.photo ? MARGIN + portraitWidth + 15 : MARGIN;
    const bioWidth = PAGE.width - MARGIN - bioX;
    const size = 11 + 10.5 * scale;
    const headingSize = 15 + 3 * scale;
    const headingGap = headingSize + 6 + 4 * scale;
    const lineHeight = size * (1.3 + .26 * scale);
    const paragraphGap = size * (.23 + .33 * scale);
    const sectionGap = hasIntro && hasAbstract ? 16 + 12 * scale : 0;
    const bio = paragraphLayout(bioContent, bioWidth, size, lineHeight, paragraphGap, cachedMeasure);
    const abstract = paragraphLayout(abstractContent, BODY_WIDTH, size, lineHeight, paragraphGap, cachedMeasure);
    const bioHeight = data.bio ? headingGap + bio.height : 0;
    const portraitHeight = paired ? Math.max(portraitWidth * 1.08, Math.min(portraitWidth * 1.52, bioHeight))
      : data.photo ? portraitWidth * 1.3 : 0;
    const introHeight = Math.max(portraitHeight, bioHeight);
    const height = introHeight + sectionGap + (hasAbstract ? headingGap + abstract.height : 0);
    const imbalance = paired ? Math.abs(bioHeight - portraitHeight) / portraitHeight : 0;
    return { bioX, bio, abstract, headingSize, headingGap, portraitWidth, portraitHeight, introHeight, sectionGap, height, imbalance };
  }

  // Favor the largest shared type size that also keeps the portrait and bio aligned.
  let fallback;
  for (let step = 10; step >= 0; step--) {
    const scale = step / 10;
    const width = 173 + 33 * scale;
    const widths = paired ? [width, width - 12, width + 9] : [width];
    const fitting = widths.map(portrait => plan(scale, portrait))
      .filter(candidate => candidate.height <= available)
      .sort((a, b) => a.imbalance - b.imbalance);
    const best = fitting[0];
    if (!best) continue;
    if (best.imbalance <= .12) return best;
    if (!fallback || best.imbalance < fallback.imbalance) fallback = best;
  }
  if (fallback) return fallback;
  for (const scale of [-.1, -.2]) {
    const tighter = plan(scale, 153);
    if (tighter.height <= available) return tighter;
  }

  // Reflow pasted line breaks when keeping every break would overflow the poster.
  const reflow = value => value
    .replace(/(\p{Script=Han})[ \t]*[\r\n]+[ \t]*(?=\p{Script=Han})/gu, '$1')
    .replace(/\s+/gu, ' ');
  const reflowedBio = reflow(bioText);
  const reflowedAbstract = reflow(abstractText);
  let compact;
  for (const scale of [0, -.1, -.2, -.3]) {
    compact = plan(scale, 149, reflowedBio, reflowedAbstract);
    if (compact.height <= available) return compact;
  }
  return compact;
}

export function makePoster(data, measure, template = false) {
  const theme = themes[data.series] || themes.Alpha;
  const items = [];
  const problems = [];
  function rect(x, y, w, h, color) { items.push({ type: 'rect', x, y, w, h, color }); }
  function text(value, x, y, size, color = theme.ink, align = 'left', justifyWidth) {
    if (value) items.push({ type: 'text', value, x, y, size, color, align, justifyWidth });
  }
  function fit(value, size, limit, min) {
    const width = measure(value, size);
    return width > limit ? Math.max(min, size * limit / width) : size;
  }
  function rows(value, x, y, width, maxSize, minSize, available, rhythm = 1.42) {
    let size = maxSize;
    let lines = wrap(value, size, width, measure);
    while (size > minSize && lines.length * size * rhythm > available) {
      size = Math.max(minSize, size - .5);
      lines = wrap(value, size, width, measure);
    }
    const maxRows = Math.max(1, Math.floor(available / (size * rhythm)));
    lines.slice(0, maxRows).forEach((line, i) => text(line, x, y + size + i * size * rhythm, size));
    return { end: y + lines.length * size * rhythm, overflow: lines.length > maxRows };
  }

  rect(0, 0, PAGE.width, PAGE.height, theme.paper);
  rect(0, FOOTER_TOP, PAGE.width, PAGE.height - FOOTER_TOP, theme.footer);
  rect(0, FOOTER_TOP - 1.25, PAGE.width, 2.5, theme.divider);
  text('中 山 大 学', MARGIN, 27, 11, theme.header);
  text('生 态 与 进 化 系 列 讲 座', PAGE.width / 2, 27, 11, theme.header, 'center');
  text(data.issue ? '第' + issueNumber(data.issue) + '讲' : '第____讲', PAGE.width - MARGIN, 27, 11, theme.header, 'right');

  const title = rows(data.title || '报告题目', MARGIN, 49, BODY_WIDTH, 30, 20, 118, 1.19);
  if (title.overflow) problems.push('报告题目太长，请缩短后再导出。');
  let mainY = Math.min(title.end, 167) + 14;
  for (const [label, name, rank, affiliation] of [
    ['主讲人', data.speakerName, data.speakerRank, data.speakerOrg],
    ['主持人', data.hostName, data.hostRank, data.hostOrg],
  ]) {
    const person = [name, rank, affiliation].filter(Boolean).join('　') || (template ? '________________________' : '');
    const personRow = rows(label + '　' + person, MARGIN, mainY, BODY_WIDTH, 20, 15, 55, 1.26);
    if (personRow.overflow) problems.push(label + '信息太长，请缩短后再导出。');
    mainY = Math.min(mainY + 55, personRow.end) + 5;
  }
  mainY += 14;

  if (template) {
    const portraitWidth = 190;
    const portraitHeight = 247;
    rect(MARGIN, mainY, portraitWidth, portraitHeight, '#ece8df');
    text('主讲人照片', MARGIN + portraitWidth / 2, mainY + portraitHeight / 2, 13, '#726656', 'center');
    text('主讲人简介', MARGIN + portraitWidth + 15, mainY + 15, 15);
    text('报告摘要', MARGIN, mainY + portraitHeight + 35, 17);
  } else {
    const bodyBottom = FOOTER_TOP - 25;
    const available = bodyBottom - mainY;
    const body = posterBody(data, available, measure);
    const slack = Math.max(0, available - body.height);
    const introY = mainY + Math.min(data.photo || data.bio ? 42 : 64, slack * .24);
    const extraSectionGap = body.sectionGap ? Math.min(39, slack * .28) : 0;
    const abstractY = introY + body.introHeight + body.sectionGap + extraSectionGap;
    if (body.height > available) {
      const section = data.bio && data.abstract ? '主讲人简介和报告摘要' : data.bio ? '主讲人简介' : '报告摘要';
      problems.push(section + '超出版面，请精简后再导出。');
    }
    if (data.photo) {
      items.push({ type: 'photo', x: MARGIN, y: introY, w: body.portraitWidth, h: body.portraitHeight });
    }
    for (const [label, block, x, top] of [
      ['主讲人简介', body.bio, body.bioX, introY],
      ['报告摘要', body.abstract, MARGIN, abstractY],
    ]) {
      if (!block.lines.length || top + body.headingSize > bodyBottom) continue;
      text(label, x, top + body.headingSize, body.headingSize);
      for (const { line, offset, justifyWidth } of block.lines) {
        const baseline = top + body.headingGap + offset;
        if (baseline + block.size * .27 > bodyBottom) break;
        text(line, x, baseline, block.size, theme.ink, 'left', justifyWidth);
      }
    }
  }

  const sealSize = 79;
  const footX = MARGIN + sealSize + 8;
  const label = 'Ecology and Evolution Seminar';
  const series = data.series === 'Beta' ? 'Beta' : 'Alpha';
  const footAvailable = PAGE.width - footX - 12;
  const titleSize = Math.min(30, 29 * footAvailable / (measure(label, 29) + measure(series, 15) + 8));
  const seriesSize = titleSize * .52;
  const footTop = FOOTER_TOP + 27;
  items.push({ type: 'seal', x: MARGIN - 4, y: footTop - 7, size: sealSize });
  text(label, footX, footTop + 25, titleSize, series === 'Alpha' ? theme.header : theme.footInk);
  text(series, footX + measure(label, titleSize) + 4, footTop + 12, seriesSize, series === 'Alpha' ? theme.header : theme.footInk);
  const details = [data.place, data.time].filter(Boolean).join('　') || '报告地点　　　　　　　　　报告时间';
  const detailsSize = fit(details, 18, footAvailable, 12);
  const detailLines = wrap(details, detailsSize, footAvailable, measure);
  if (detailLines.length > 2) problems.push('报告时间和地点太长，请缩短后再导出。');
  detailLines.slice(0, 2).forEach((line, i) => text(line, footX, footTop + 53 + i * 19, detailsSize, theme.footInk));
  const organizers = data.organizers || '中山大学生态学院';
  const orgSize = fit(organizers, 12, PAGE.width - MARGIN - 87, 9);
  const orgLines = wrap(organizers, orgSize, PAGE.width - MARGIN - 87, measure);
  if (orgLines.length > 2) problems.push('主办方信息太长，请缩短后再导出。');
  text('主 办 方', MARGIN, PAGE.height - 24, 11, series === 'Alpha' ? theme.header : theme.footInk);
  orgLines.slice(0, 2).forEach((line, i) => text(line, 87, PAGE.height - 24 + i * 13, orgSize, series === 'Alpha' ? theme.header : theme.footInk));

  return { items, theme, problems };
}

function hexColor(hex) {
  return globalThis.PDFLib.rgb(...hex.slice(1).match(/../g).map(channel => parseInt(channel, 16) / 255));
}

export function getFont(fontBytes) {
  const typeface = globalThis.fontkit.create(fontBytes);
  return {
    measure(value, size) {
      const width = typeface.layout(value).glyphs.reduce((sum, glyph) => sum + glyph.advanceWidth, 0);
      return size * width / typeface.unitsPerEm;
    },
    missing(value) {
      return [...new Set(Array.from(value).filter(c => !/\s/u.test(c) && !typeface.hasGlyphForCodePoint(c.codePointAt(0))))];
    },
  };
}

export async function exportPoster(data, layout, assets, approval) {
  const pdf = await globalThis.PDFLib.PDFDocument.create();
  pdf.registerFontkit(globalThis.fontkit);
  // Keep the complete typeface available for editing and accurate rendering in PDF viewers.
  const font = await pdf.embedFont(assets.font, { subset: false });
  const [mmW, mmH] = A1_MM;
  const page = pdf.addPage([mmW * 72 / 25.4, mmH * 72 / 25.4]);
  const scale = page.getWidth() / PAGE.width;
  const pdfY = top => page.getHeight() - top * scale;
  const photo = data.photo ? await pdf.embedJpg(decodePhoto(data.photo)) : null;
  for (const item of layout.items) {
    if (item.type === 'rect') {
      const height = item.y + item.h >= PAGE.height ? page.getHeight() - item.y * scale : item.h * scale;
      page.drawRectangle({ x: item.x * scale, y: pdfY(item.y) - height, width: item.w * scale, height, color: hexColor(item.color) });
    } else if (item.type === 'text') {
      const size = item.size * scale;
      const w = font.widthOfTextAtSize(item.value, size);
      const x = item.x * scale - (item.align === 'center' ? w / 2 : item.align === 'right' ? w : 0);
      const options = { x, y: pdfY(item.y), size, color: hexColor(item.color), font };
      if (item.justifyWidth) {
        const glyphs = font.encodeText(item.value).asString().length / 4;
        const spacing = Math.max(0, (item.justifyWidth * scale - w) / Math.max(1, glyphs - 1));
        const lib = globalThis.PDFLib;
        page.pushOperators(lib.pushGraphicsState(), lib.setCharacterSpacing(spacing));
        page.drawText(item.value, options);
        page.pushOperators(lib.popGraphicsState());
      } else {
        page.drawText(item.value, options);
      }
    } else if (item.type === 'photo') {
      const height = item.h * scale;
      const width = item.w * scale;
      const s = Math.max(width / photo.width, height / photo.height);
      const photoW = photo.width * s;
      const photoH = photo.height * s;
      const x = item.x * scale;
      const y = pdfY(item.y + item.h);
      const lib = globalThis.PDFLib;
      page.pushOperators(lib.pushGraphicsState(), lib.rectangle(x, y, width, height), lib.clip(), lib.endPath());
      page.drawImage(photo, { x: x + (width - photoW) / 2, y: y + (height - photoH) / 2, width: photoW, height: photoH });
      page.pushOperators(lib.popGraphicsState());
    } else {
      const seal = assets.seals[data.series];
      const s = item.size / Math.max(seal.w, seal.h);
      page.drawEllipse({ x: (item.x + item.size / 2) * scale, y: pdfY(item.y + item.size / 2), xScale: item.size * .48 * scale, yScale: item.size * .48 * scale, color: hexColor('#fffaf1') });
      for (const [path, dx, dy] of seal.paths) {
        page.drawSvgPath(path, { x: (item.x + dx * s) * scale, y: pdfY(item.y + dy * s), scale: s * scale, color: hexColor(layout.theme.seal) });
      }
    }
  }
  pdf.setTitle(data.title || '生态与进化系列讲座 ' + data.series + ' 空白模板');
  pdf.setSubject('Ecology and Evolution Seminar ' + data.series);
  pdf.setLanguage('zh-CN');
  if (approval) {
    await appendApproval(pdf, approval.bytes);
    appendComparison(pdf, font, approval);
    await pdf.attach(approval.bytes, ORIGINAL_APPROVAL, {
      mimeType: 'application/pdf',
      description: '学校系统导出的审批表原始 PDF',
    });
  }
  return pdf.save();
}

async function appendApproval(pdf, bytes) {
  const original = await globalThis.PDFLib.PDFDocument.load(bytes);
  const pages = original.getPages();
  if (pages.length === 1) {
    const [copy] = await pdf.copyPages(original, [0]);
    pdf.addPage(copy);
    return;
  }
  const cols = 2;
  const rows = Math.ceil(pages.length / cols);
  const gutter = 8;
  const maxWidth = Math.max(...pages.map(page => page.getWidth()));
  const maxHeight = Math.max(...pages.map(page => page.getHeight()));
  const isA4Spread = pages.length === 2 && maxWidth <= 605 && maxHeight <= 855;
  const sheetWidth = isA4Spread ? 420 * 72 / 25.4 : cols * maxWidth + gutter;
  const sheetHeight = isA4Spread ? 297 * 72 / 25.4 : rows * maxHeight + (rows - 1) * gutter;
  const cellWidth = (sheetWidth - gutter) / cols;
  const cellHeight = (sheetHeight - (rows - 1) * gutter) / rows;
  const sheet = pdf.addPage([sheetWidth, sheetHeight]);
  const embedded = await pdf.embedPages(pages);
  embedded.forEach((page, i) => {
    const scale = Math.min(cellWidth / page.width, cellHeight / page.height);
    const x = (i % cols) * (cellWidth + gutter) + (cellWidth - page.width * scale) / 2;
    const y = sheetHeight - Math.floor(i / cols) * (cellHeight + gutter) - (cellHeight + page.height * scale) / 2;
    sheet.drawPage(page, { x, y, xScale: scale, yScale: scale });
  });
}

function excerpt(value, against, limit) {
  const chars = [...value.replace(/\s+/gu, ' ')];
  if (chars.length <= limit) return chars.join('');
  const other = [...against.replace(/\s+/gu, '')];
  let otherIndex = 0;
  const difference = chars.findIndex(c => c !== ' ' && c !== other[otherIndex++]);
  const start = Math.max(0, Math.min(chars.length - limit, difference - Math.floor(limit / 2)));
  return (start ? '…' : '') + chars.slice(start, start + limit).join('') + (start + limit < chars.length ? '…' : '');
}

function appendComparison(pdf, font, approval) {
  const page = pdf.addPage([595.28, 841.89]);
  const margin = 42;
  const width = page.getWidth() - margin * 2;
  const red = hexColor('#9e221e');
  const measure = (value, size) => font.widthOfTextAtSize(value, size);
  const draw = (value, y, size) => page.drawText(value, { x: margin, y, size, color: red, font });
  const { changes, additions, photoProvided } = approval.comparison;
  draw('海报与审批表核对说明', 780, 26);
  draw(approval.serial ? '审批表流水号　' + approval.serial : '核对依据　随附的学校讲座论坛审批表', 750, 11);
  page.drawLine({ start: { x: margin, y: 735 }, end: { x: page.getWidth() - margin, y: 735 }, thickness: .7, color: red });

  function linesFor(size, limit) {
    const original = changes.flatMap(change => [
      { text: change.label, heading: true },
      ...wrap('审批表　' + excerpt(change.expected, change.actual, limit), size, width, measure).map(text => ({ text })),
      ...wrap('海　报　' + excerpt(change.actual, change.expected, limit), size, width, measure).map(text => ({ text })),
    ]);
    if (!original.length) original.push({ text: '已比对的字段一致。', heading: true });
    if (additions.length) {
      original.push({ text: '审批表未列明的补充信息', heading: true });
      original.push(...wrap(additions.join('、'), size, width, measure).map(text => ({ text })));
    }
    if (photoProvided) original.push({ text: '报告人照片由填写人提供，请人工核对。' });
    return original;
  }

  let size = 12;
  let limit = 125;
  let lines = linesFor(size, limit);
  const height = () => lines.reduce((sum, row) => sum + size * 1.42 + (row.heading ? 5 : 0), 0);
  while (height() > 650 && (size > 9 || limit > 24)) {
    if (size > 9) size -= .5;
    else limit -= 10;
    lines = linesFor(size, limit);
  }
  let y = 704;
  for (const row of lines) {
    if (row.heading) y -= 5;
    draw(row.text, y, row.heading ? size + .5 : size);
    y -= size * 1.42;
  }
  draw('如有出入，请以随附审批表为准，并按学校要求核对。', 34, 9);
}

function decodePhoto(photo) {
  const raw = atob(photo.split(',')[1]);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

