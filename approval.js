const approvalHeader = /中山大学讲座论坛审批表/u;
const finalOpinionLabel = '主办单位终审意见';
const approvalSection = /^(?:审批意见|(?:主办单位)?(?:初审|复审|终审)意见|党委宣传部|学校审批意见|审批结果|[此本该]件已完成|附件|备注)/u;
const approvalSignature = /^(?:审批人|审批时间|审核人|审核时间|签署时间|签字)/u;
// USC exports some full characters as CJK radicals. These supplement characters
// from its PDF text layer have no NFKC mapping.
const radicalIdeographs = {
  '⺠': '民', '⻅': '见', '⻆': '角', '⻓': '长',
  '⻛': '风', '⻝': '食', '⻢': '马', '⻬': '齐',
};
const restoreIdeographs = value => value.replace(/[\u2e80-\u2eff\u2f00-\u2fdf]/gu,
  radical => radicalIdeographs[radical] ?? radical.normalize('NFKC'));
const approvalText = value => value.normalize('NFKC').replace(/\s+/gu, '');
const placeholder = /^(?:无|暂无|待定|未填写|[-—/]+)$/u;
const tidy = value => value.trim().replace(/\s+/gu, ' ');
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s，。；、：！？（）【】《》“”‘’\-—–,.!?;:()[\]'"]/gu, '');
const reDate = /(?:(\d{4})\s*[-./年]\s*)?(\d{1,2})\s*[-./月]\s*(\d{1,2})\s*日?/gu;
const reClock = /(?:^|[^\d])([01]?\d|2[0-3])\s*(?:[:：]\s*([0-5]\d)(?!\d)|[点时]\s*(?:([0-5]\d)\s*分?|(半))?)/gu;
const labels = {
  title: '报告题目', speakerName: '报告人姓名', speakerRank: '报告人职称',
  speakerOrg: '报告人单位', bio: '报告人简介', abstract: '报告摘要',
  hostName: '主持人姓名', hostRank: '主持人职称', hostOrg: '主持人单位',
  place: '报告地点', organizers: '主办方', series: '讲座系列', issue: '讲次',
};

function textRows(items, pageNumber) {
  const rows = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [, , , , x, y] = item.transform;
    let row = rows.find(r => Math.abs(r.y - y) <= 2);
    if (!row) {
      row = { cells: [], y, pageNumber };
      rows.push(row);
    }
    row.cells.push({ x, right: x + item.width, height: item.height, text: restoreIdeographs(item.str) });
  }
  return rows.sort((a, b) => b.y - a.y).map(row => {
    const cells = [];
    for (const fragment of row.cells.sort((a, b) => a.x - b.x)) {
      const previous = cells[cells.length - 1];
      const gap = previous ? fragment.x - previous.right : Infinity;
      if (previous && gap <= Math.min(3, Math.min(previous.height, fragment.height) * .35)) {
        // Keep gaps between Latin words while rejoining individually encoded glyphs.
        const wordSpace = gap >= fragment.height * .15 &&
          /[a-z0-9]$/i.test(previous.text) && /^[a-z0-9]/i.test(fragment.text);
        previous.text += (wordSpace ? ' ' : '') + fragment.text;
        previous.right = Math.max(previous.right, fragment.right);
      } else {
        cells.push(fragment);
      }
    }
    return { ...row, cells, text: cells.map(cell => cell.text).join(' ') };
  });
}

function finalOpinionHeading(row) {
  let label = '';
  for (const [index, cell] of row.cells.entries()) {
    label += approvalText(cell.text);
    if (label.startsWith(finalOpinionLabel)) {
      return { column: row.cells[0].x, index, inline: label.slice(finalOpinionLabel.length) };
    }
    if (!finalOpinionLabel.startsWith(label)) break;
  }
  return undefined;
}

function finalOpinion(pages) {
  for (const page of [...pages].reverse()) {
    for (let i = page.length - 1; i >= 0; i--) {
      const heading = finalOpinionHeading(page[i]);
      if (!heading) continue;

      // The table label is vertically centered. The preceding signer row marks
      // the end of the previous opinion even if the final text begins above its label.
      let start = i;
      for (let j = i - 1; j >= 0; j--) {
        if (page[j].cells.some(cell => approvalSignature.test(approvalText(cell.text)))) {
          start = j + 1;
          break;
        }
        const label = approvalText(page[j].cells[0].text);
        if (approvalSection.test(label)) {
          if (label === '审批意见') start = j + 1;
          break;
        }
      }

      const text = [];
      for (let j = start; j < page.length; j++) {
        const cells = page[j].cells;
        if (j > i && (approvalSection.test(approvalText(cells[0].text)) ||
          cells.some(cell => approvalSignature.test(approvalText(cell.text))))) break;
        if (j === i) {
          text.push(heading.inline, ...cells.slice(heading.index + 1).map(cell => cell.text));
        } else {
          text.push(...cells.filter(cell => cell.x > heading.column + 20).map(cell => cell.text));
        }
      }
      return approvalText(text.join(''));
    }
  }
  return '';
}

function approvedToHold(opinion) {
  if (/(?:不予(?:同意|批准|举办)|不同意|未同意|不宜举办|暂缓举办|驳回|否决)/u.test(opinion)) return false;
  return opinion.split(/[。；;！？!?]+/u).some(sentence => {
    if (!sentence.includes('同意举办')) return false;
    return !/(?:拟|建议|提请|请示|请填写|提示填写|是否|待定)[^,，]*同意举办|同意举办.*(?:待审批|请.{0,12}审批|审批通过后)/u.test(sentence);
  });
}

export function extractApproval(pages) {
  const rows = pages.flat();
  if (!rows.length) throw new Error('未读取到审批表文字，请从学校申报系统下载原始 PDF。');
  if (!approvalHeader.test(approvalText(rows.slice(0, 8).map(row => row.text).join('')))) {
    throw new Error('文件标题与《中山大学讲座论坛审批表》不符，请上传学校系统导出的审批表 PDF。');
  }
  if (!approvedToHold(finalOpinion(pages))) {
    const error = new Error('审批表的「主办单位终审意见」尚未识别到「同意举办」。请等终审同意后重新导出审批表。');
    error.name = 'ApprovalIncompleteError';
    throw error;
  }

  function anchor(names, subset = rows) {
    const wanted = Array.isArray(names) ? names : [names];
    for (const row of subset) {
      const found = row.cells.find(cell => wanted.includes(cell.text.trim().replace(/[：:]$/u, '')));
      if (found) return { row, cell: found };
    }
    return null;
  }
  function cellValue(names, following = [], subset = rows) {
    const mark = anchor(names, subset);
    if (!mark) return '';
    const start = mark.row.cells.indexOf(mark.cell) + 1;
    const end = mark.row.cells.findIndex((cell, i) => i >= start && following.includes(cell.text.trim()));
    const value = tidy(mark.row.cells.slice(start, end < 0 ? undefined : end).map(cell => cell.text).join(' '));
    return placeholder.test(value) ? '' : value;
  }
  function area(name, before, after) {
    const mark = anchor(name);
    if (!mark) return '';
    const page = pages[mark.row.pageNumber - 1];
    const index = page.indexOf(mark.row);
    const previous = [...page.slice(0, index)].reverse().find(row => anchor(before, [row]));
    const next = page.slice(index + 1).find(row => anchor(after, [row]));
    return page.slice(previous ? page.indexOf(previous) + 1 : index, next ? page.indexOf(next) : index + 1)
      .map(row => row.cells.filter(cell => cell.x > mark.cell.x + 75).map(cell => cell.text).join(''))
      .map(tidy).filter(Boolean).join('');
  }

  const speakerStart = anchor('主讲人信息');
  const speakerEnd = anchor('活动类型');
  const speakerRows = speakerStart ? rows.slice(rows.indexOf(speakerStart.row) + 1, speakerEnd ? rows.indexOf(speakerEnd.row) : undefined) : rows;
  const title = area('讲座论坛名称', '讲座类型', ['举办时间', '举办日期']) ||
    cellValue('讲座论坛名称') || cellValue('关联讲座论坛名称');
  const startDate = cellValue(['开始日期', '开始时间'], ['结束日期', '结束时间']);
  const endDate = cellValue(['结束日期', '结束时间']);
  const timeField = !startDate ? cellValue(['举办时间', '举办日期', '报告时间']) : '';
  const dates = datesIn([startDate, endDate, timeField].filter(Boolean).join(' '));
  const clocks = clocksIn([startDate, endDate, timeField].filter(Boolean).join(' '));
  const time = [dates.map(([year, month, day]) => (year ? year + '年' : '') + month + '月' + day + '日').join('至'), clocks.join('–')].filter(Boolean).join(' ');
  const organizers = [cellValue(['主办单位', '主办方'], ['主办单位类型']), cellValue('校外联合主办单位')]
    .map(value => value === '生态学院' ? '中山大学生态学院' : value).filter(Boolean).join('　');
  const fields = {
    title,
    speakerName: cellValue(['姓名', '主讲人姓名', '报告人姓名'], ['供职单位', '所在单位', '工作单位'], speakerRows),
    speakerRank: cellValue(['职务/职称', '职务／职称', '职称'], ['国家/地区', '国家／地区'], speakerRows),
    speakerOrg: cellValue(['供职单位', '所在单位', '工作单位'], ['职务/职称', '国家/地区'], speakerRows),
    bio: area('个人介绍', ['职务/职称', '职务／职称', '职称'], ['照片', '联系方式', '活动类型']) ||
      cellValue(['个人介绍', '主讲人简介', '报告人简介']),
    abstract: cellValue(['报告摘要', '讲座摘要']),
    hostName: cellValue(['主持人姓名', '主持人'], ['主持人职称', '主持人单位']),
    hostRank: cellValue('主持人职称', ['主持人单位']),
    hostOrg: cellValue('主持人单位'),
    place: cellValue(['具体地点', '报告地点']) || cellValue('举办地点'),
    organizers, time,
    series: cellValue('讲座系列'),
    issue: cellValue(['讲次', '第几讲']),
  };
  if (!/^(Alpha|Beta)$/u.test(fields.series)) fields.series = '';
  if (!/^[1-9][0-9]{0,3}$/u.test(fields.issue)) fields.issue = '';
  if (/^校(?:内|外)$/u.test(fields.place)) fields.place = '';
  return { fields, dates, clocks, serial: cellValue('流水号'), topicSummary: cellValue('讲座论坛的主要内容'), pageCount: pages.length };
}

function photoCell(pages) {
  const isPhoto = cell => /^(?:主讲人|报告人)?照片[：:]?$/u.test(cell.text.trim());
  for (const rows of pages) {
    const index = rows.findIndex(row => row.cells.some(isPhoto));
    if (index < 0) continue;
    const row = rows[index];
    const label = row.cells.find(isPhoto);
    const contact = row.cells.find(cell => /^联系方式[：:]?$/u.test(cell.text.trim()));
    const above = rows[index - 1]?.y ?? row.y + 120;
    const below = rows.slice(index + 1).find(other =>
      other.cells.some(cell => cell.x <= label.x + 12))?.y ?? row.y - 120;
    return { pageNumber: row.pageNumber, box: [label.x + 22, below + 4, contact ? contact.x - 2 : label.x + 265, above + 3] };
  }
  return undefined;
}

function inPhotoCell(image, cell) {
  const [left, bottom, right, top] = image;
  const width = right - left;
  const height = top - bottom;
  if (Math.min(width, height) < 18 || height / width > 3 || width / height > 3) return false;
  const overlapWidth = Math.max(0, Math.min(right, cell[2]) - Math.max(left, cell[0]));
  const overlapHeight = Math.max(0, Math.min(top, cell[3]) - Math.max(bottom, cell[1]));
  return overlapWidth * overlapHeight >= width * height * .83;
}

async function readPhoto(page, cell, { OPS, Util }) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const images = [];
  const stack = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  for (const [i, op] of fnArray.entries()) {
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (op === OPS.paintFormXObjectBegin && argsArray[i]?.[0]) {
        matrix = Util.transform(matrix, argsArray[i][0]);
      }
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      matrix = stack.pop() || matrix;
    } else if (op === OPS.transform) {
      matrix = Util.transform(matrix, argsArray[i]);
    } else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) {
      const points = [[0, 0], [0, 1], [1, 0], [1, 1]].map(point => Util.applyTransform(point, matrix));
      const xs = points.map(point => point[0]);
      const ys = points.map(point => point[1]);
      const image = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      if (inPhotoCell(image, cell)) images.push(image);
    }
  }
  const area = image => (image[2] - image[0]) * (image[3] - image[1]);
  images.sort((a, b) => area(b) - area(a));
  const image = images[0];
  if (!image) return '';

  const scale = Math.min(12, 1550 / Math.max(image[2] - image[0], image[3] - image[1]));
  const viewport = page.getViewport({ scale });
  const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(image);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(Math.abs(x2 - x1)));
  canvas.height = Math.max(1, Math.round(Math.abs(y2 - y1)));
  try {
    await page.render({
      canvasContext: canvas.getContext('2d'), viewport,
      transform: [1, 0, 0, 1, -Math.min(x1, x2), -Math.min(y1, y2)],
      background: '#ffffff',
    }).promise;
    return canvas.toDataURL('image/jpeg', .93);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

let readerPromise;
let readerVersion = 0;

function readerUnavailable(cause) {
  const error = new Error('PDF 读取组件加载失败。请点击「重试读取审批表」；如果仍失败，请用系统浏览器打开此网页。', { cause });
  error.name = 'PdfReaderUnavailableError';
  return error;
}

function loadReader() {
  if (!readerPromise) {
    const version = '1.0.1-' + readerVersion++;
    const readerUrl = new URL('./assets/pdf-reader.mjs?v=' + version, import.meta.url);
    readerPromise = import(readerUrl.href).then(pdfjs => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('./assets/pdf-reader-worker.mjs?v=' + version, import.meta.url).href;
      return pdfjs;
    }).catch(error => {
      readerPromise = undefined;
      throw readerUnavailable(error);
    });
  }
  return readerPromise;
}

export async function verifyApproval(bytes) {
  const pdfjs = await loadReader();
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (error) {
      if (error.name === 'PasswordException') throw new Error('此 PDF 受密码保护。请使用学校系统直接导出的审批表 PDF。');
      if (error.name === 'InvalidPDFException') throw new Error('此 PDF 无法解析，文件可能未下载完整。请从学校系统重新下载审批表。');
      if (/worker|network|loading|fetch|module/i.test(error.message || '')) {
        readerPromise = undefined;
        throw readerUnavailable(error);
      }
      throw error;
    }
    if (doc.numPages > 12) throw new Error('审批表超过 12 页，请上传系统导出的审批表 PDF。');
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { items } = await page.getTextContent();
      pages.push(textRows(items, i));
    }
    const approval = extractApproval(pages);
    const cell = photoCell(pages);
    let photo = '';
    if (cell && typeof document !== 'undefined') {
      try {
        photo = await readPhoto(await doc.getPage(cell.pageNumber), cell.box, pdfjs);
      } catch {
        // A picture that cannot be recovered from the original can be supplied on the form.
      }
    }
    return { ...approval, bytes, photo };
  } finally {
    await task.destroy().catch(error => console.warn('PDF 读取组件清理失败', error));
  }
}

function datesIn(value) {
  const unique = new Map();
  for (const [, year, month, day] of value.replace(reClock, ' ').matchAll(reDate)) {
    if (+month < 1 || +month > 12 || +day < 1 || +day > 31) continue;
    const date = [year ? +year : null, +month, +day];
    unique.set(date.join('-'), date);
  }
  return [...unique.values()];
}

export function clocksIn(value) {
  return [...new Set([...value.matchAll(reClock)].map(([, h, minutes, chineseMinutes, half]) =>
    `${h.padStart(2, '0')}:${minutes || chineseMinutes || (half ? '30' : '00')}`))];
}

function equivalent(key, actual, approved) {
  if (key === 'organizers') {
    const school = value => normalize(value).replace(/^中山大学生态学院/u, '生态学院');
    return school(actual) === school(approved);
  }
  return normalize(actual) === normalize(approved);
}

function formatDate(date) {
  const [y, m, d] = date;
  return (y ? y + '年' : '') + m + '月' + d + '日';
}

export function compareApproval(data, approval) {
  const changes = [];
  const additions = [];
  for (const [key, label] of Object.entries(labels)) {
    const actual = data[key];
    const expected = approval.fields[key];
    if (!expected) {
      if (actual) additions.push(label);
    } else if (!actual || !equivalent(key, actual, expected)) {
      changes.push({ label, actual: actual || '未填写', expected });
    }
  }
  const actualDates = datesIn(data.time);
  if (approval.dates.length) {
    const sameDay = (a, b) => a[1] === b[1] && a[2] === b[2] && (!a[0] || !b[0] || a[0] === b[0]);
    if (actualDates.length !== approval.dates.length || !approval.dates.every((date, i) => sameDay(date, actualDates[i]))) {
      changes.push({ label: '举办日期', expected: approval.dates.map(formatDate).join('至'), actual: actualDates.map(formatDate).join('至') || '海报时间中未识别到日期' });
    }
  } else if (data.time) additions.push('举办日期');
  const actualClocks = clocksIn(data.time);
  if (approval.clocks.length) {
    if (actualClocks.join('/') !== approval.clocks.join('/')) {
      changes.push({ label: '起止时刻', expected: approval.clocks.join('–'), actual: actualClocks.join('–') || '未填写' });
    }
  } else if (actualClocks.length) additions.push('具体时刻');
  return { changes, additions, photoProvided: !!data.photo && data.photo !== approval.photo };
}
