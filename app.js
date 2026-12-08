import { PAGE, makePoster, getFont, exportPoster } from './poster.js?v=1.0.4';
import { verifyApproval, compareApproval } from './approval.js?v=1.0.8';
import { prepareMobileDownloads, createMobilePdfLinks } from './pdf-download.js?v=1.0.2';

const form = document.querySelector('#poster-form');
const byId = id => document.getElementById(id);
const inputs = [...form.elements].filter(field => field.name);
const bodyFields = [form.elements.bio, form.elements.abstract];
const bodyLimit = 500;
const art = byId('art');
const status = byId('asset-status');
const notice = byId('layout-message');
const result = byId('result');
const exportButton = byId('export');
const defaults = { series: 'Beta', paper: 'A1', organizers: '中山大学生态学院' };
const svgNS = 'http://www.w3.org/2000/svg';
const fromWeChat = /MicroMessenger/i.test(navigator.userAgent);
const mobileLayout = /Android|iPhone|iPad|iPod|Windows Phone/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const onMobile = fromWeChat || mobileLayout;
const timePattern = /^([01]?[0-9]|2[0-3]):?([0-5][0-9])$/;
const timeNames = ['startTime', 'endTime'];
const timePickers = mobileLayout ? timeNames.map(name => addTimePicker(form.elements[name])) : [];
if (mobileLayout) {
  document.documentElement.classList.add('mobile-layout');
  byId('preview').setAttribute('aria-labelledby', 'mobile-export-title');
  byId('wechat-help').textContent = '微信里可试「下载 PDF」或「保存或分享 PDF」，保存后在手机文件中打开检查。如果仍无法保存，可复制文字草稿链接，在系统浏览器中重新生成。';
}
let photo = '';
let assets;
let assetLoad;
const scriptLoads = new Map();
const extraFonts = new Map();
let typeface;
let previewTypeface;
let generating = false;
let exported;
let previousUrl;
let pdfLinks;
let frame;
let photoEpoch = 0;
let approval;
let approvalEpoch = 0;
let approvalToRetry;
let pendingDraft;
let manualPoster = false;

const confirmApplication = byId('confirm-application');
const stages = [1, 2, 3, 4].map(number => byId('step-' + number));

function approvalStepComplete() {
  return confirmApplication.checked && !!approval;
}

function updateExportButton() {
  exportButton.disabled = generating || (mobileLayout ? !approvalStepComplete() : !assets);
}

function updateWorkflow(scrollToNext = false) {
  const firstDone = confirmApplication.checked;
  const secondDone = approvalStepComplete();
  const thirdDone = secondDone && (!!previousUrl || manualPoster);
  const status = [
    { allowed: true, done: firstDone },
    { allowed: firstDone, done: secondDone },
    { allowed: secondDone, done: thirdDone },
    { allowed: thirdDone, done: false },
  ];
  let next;
  stages.forEach((stage, i) => {
    const { allowed, done } = status[i];
    if (scrollToNext && allowed && stage.dataset.state === 'locked') next = stage;
    stage.dataset.state = !allowed ? 'locked' : done ? 'done' : 'active';
    stage.querySelector('.step-body').hidden = !allowed;
    const indicator = stage.querySelector('.step-completed');
    if (indicator) indicator.hidden = !done;
  });
  updateExportButton();
  if (next) next.scrollIntoView({ block: 'nearest' });
}


function svg(name, attrs = {}, content) {
  const node = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (content !== undefined) node.textContent = content;
  return node;
}

function snapshot() {
  const data = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
  for (const name of timeNames) data[name] = formatTime(data[name]);
  const [year, month, day] = data.reportDate.split('-').map(Number);
  const weekday = '日一二三四五六'[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  const date = year && month && day ? `${year}年${month}月${day}日（周${weekday}）` : '';
  const hours = [data.startTime, data.endTime].filter(Boolean).join('–');
  return { ...data, time: [date, hours].filter(Boolean).join(' '), photo };
}

function formatTime(value) {
  const parts = timePattern.exec(value);
  return parts ? parts[1].padStart(2, '0') + ':' + parts[2] : '';
}

function addTimePicker(field) {
  const label = field.labels[0];
  const select = document.createElement('select');
  select.id = field.id + '-picker';
  select.setAttribute('aria-label', label.textContent + '选项');
  const placeholder = new Option('选择整点或半点', '');
  placeholder.disabled = true;
  select.add(placeholder);
  select.add(new Option('手动输入', 'manual'));
  for (let hour = 0; hour < 24; hour++) {
    const prefix = String(hour).padStart(2, '0') + ':';
    for (const minutes of ['00', '30']) select.add(new Option(prefix + minutes));
  }
  field.before(select);
  field.type = 'text';
  field.inputMode = 'numeric';
  field.pattern = timePattern.source;
  field.maxLength = 5;
  field.placeholder = '例如 15:35 或 1535';
  field.title = '请输入 24 小时制时间，例如 15:35 或 1535';

  function updateMode() {
    const manual = select.value === 'manual';
    field.hidden = !manual;
    field.required = manual;
    select.required = !manual;
    label.htmlFor = manual ? field.id : select.id;
  }

  function sync() {
    const time = formatTime(field.value);
    field.value = time;
    select.value = !time || /:(00|30)$/.test(time) ? time : 'manual';
    updateMode();
  }

  select.addEventListener('change', () => {
    const manual = select.value === 'manual';
    if (!manual) field.value = select.value;
    updateMode();
    if (manual) {
      field.focus();
      field.select();
    }
    changed();
  });
  field.addEventListener('change', () => {
    const time = formatTime(field.value);
    if (time) field.value = time;
  });
  sync();
  return { select, sync };
}

function showPhoto(data, label) {
  photo = data;
  const status = byId('photo-label');
  status.textContent = label;
  status.dataset.missing = String(!data);
  byId('remove-photo').hidden = !data;
}

function populate(data, sourcePhoto) {
  for (const field of inputs) {
    const entry = data[field.name];
    const value = typeof entry === 'string' ? entry : defaults[field.name] || '';
    if (field.type === 'radio') field.checked = field.value === value;
    else field.value = field.maxLength > 0 ? value.slice(0, field.maxLength) : value;
  }
  for (const picker of timePickers) picker.sync();
  byId('photo').value = '';
  ++photoEpoch;
  const message = sourcePhoto ? '已从审批表载入报告人照片' : '审批表里未识别到报告人照片，请上传 JPG、PNG 或 WebP。';
  showPhoto(sourcePhoto, message);
  changed();
}

function draw(data, layout) {
  const poster = svg('svg', { viewBox: `0 0 ${PAGE.width} ${PAGE.height}`, 'aria-hidden': 'true' });
  for (const item of layout.items) {
    if (item.type === 'rect') {
      poster.append(svg('rect', { x: item.x, y: item.y, width: item.w, height: item.h, fill: item.color }));
    } else if (item.type === 'text') {
      const anchor = item.align === 'right' ? 'end' : item.align === 'center' ? 'middle' : 'start';
      const attrs = { x: item.x, y: item.y, 'font-size': item.size, fill: item.color, 'text-anchor': anchor, 'xml:space': 'preserve' };
      if (item.justifyWidth) Object.assign(attrs, { textLength: item.justifyWidth, lengthAdjust: 'spacing' });
      poster.append(svg('text', attrs, item.value));
    } else if (item.type === 'photo') {
      poster.append(svg('image', { x: item.x, y: item.y, width: item.w, height: item.h, href: data.photo, preserveAspectRatio: 'xMidYMid slice' }));
    } else {
      const seal = assets.seals[data.series] || assets.seals.Alpha;
      const scale = item.size / Math.max(seal.w, seal.h);
      const group = svg('g', { transform: `translate(${item.x} ${item.y}) scale(${scale})`, fill: layout.theme.seal });
      group.append(svg('circle', { cx: seal.w / 2, cy: seal.h / 2, r: Math.max(seal.w, seal.h) * .48, fill: '#fffaf1' }));
      for (const [d, dx, dy] of seal.paths) group.append(svg('path', { d, transform: `translate(${dx} ${dy})` }));
      poster.append(group);
    }
  }
  art.replaceChildren(poster);
}

function reportLayout(layout) {
  notice.hidden = layout.problems.length === 0;
  notice.textContent = layout.problems.join(' ');
}

function render() {
  const diffNotice = byId('approval-diff');
  const data = snapshot();
  const differences = approval ? compareApproval(data, approval).changes.filter(change => change.actual !== '未填写') : [];
  diffNotice.hidden = !differences.length;
  diffNotice.textContent = differences.length ? '与审批表不同：' + differences.map(change => change.label).join('、') : '';
  if (!assets || mobileLayout) return;
  const template = ![data.title, data.speakerName, data.abstract, data.photo, data.bio].some(Boolean);
  const layout = makePoster(data, (previewTypeface || typeface).measure, template);
  draw(data, layout);
  reportLayout(layout);
}

function setStatus(text) {
  status.textContent = text;
  status.hidden = !text;
}

function releasePdf() {
  if (pdfLinks) pdfLinks.dispose();
  else if (previousUrl) URL.revokeObjectURL(previousUrl);
}

function updateBodyLimits() {
  for (const field of bodyFields) {
    const count = Array.from(field.value.replace(/\s/gu, '')).length;
    const excess = count - bodyLimit;
    const message = excess > 0 ? `已输入 ${count} 字，最多可填 ${bodyLimit} 字。请删减 ${excess} 字。` : '';
    field.setCustomValidity(message);
    const warning = byId(field.name + '-limit');
    warning.hidden = !message;
    warning.textContent = message;
  }
}

function changed() {
  updateBodyLimits();
  result.hidden = true;
  if (mobileLayout) notice.hidden = true;
  releasePdf();
  pdfLinks = undefined;
  previousUrl = undefined;
  exported = undefined;
  updateWorkflow();
  status.hidden = !!assets;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(render);
}

async function fetchAsset(path, method, timeout = mobileLayout ? 90000 : 45000) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  try {
    return await Promise.race([
      fetch('./assets/' + path, controller ? { signal: controller.signal } : {}).then(response => {
        if (!response.ok) throw new Error('资源载入失败：' + path);
        return response[method]();
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('排版资源下载超时：' + path));
          controller?.abort();
        }, timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function suggestLectureNumber(attempt) {
  const issue = form.elements.issue;
  let edited = false;
  const recordEdit = () => { edited = true; };
  issue.addEventListener('input', recordEdit, { once: true });
  try {
    const { latest, url } = await fetchAsset('lecture-number.json', 'json', 5000);
    if (attempt !== approvalEpoch || !Number.isInteger(latest) || latest < 1 || latest >= 9999) return;
    const article = new URL(url);
    if (article.origin !== 'https://mp.weixin.qq.com') return;
    const next = String(latest + 1);
    const source = byId('issue-source');
    source.href = article.href;
    source.textContent = '第 ' + latest + ' 讲的公众号预告';
    byId('issue-next').textContent = next;
    byId('issue-suggestion').hidden = false;
    if (!edited && !issue.value) {
      issue.value = next;
      changed();
    }
  } catch {
    // The form still accepts a manually entered lecture number.
  } finally {
    issue.removeEventListener('input', recordEdit);
  }
}

function loadScript(filename) {
  if (scriptLoads.has(filename)) return scriptLoads.get(filename);
  const loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./assets/' + filename, import.meta.url);
    const timer = setTimeout(failed, mobileLayout ? 90000 : 45000);
    function failed() {
      clearTimeout(timer);
      script.remove();
      scriptLoads.delete(filename);
      reject(new Error('无法加载海报排版组件：' + filename));
    }
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = failed;
    document.head.append(script);
  });
  scriptLoads.set(filename, loading);
  return loading;
}

function addPreviewFont(fontBuffer) {
  if (mobileLayout || typeof FontFace !== 'function') return;
  const previewFont = new FontFace('Poster', fontBuffer);
  previewFont.load().then(loaded => document.fonts.add(loaded)).catch(console.error);
}

async function loadAssets() {
  const [fontBuffer, Alpha, Beta] = await Promise.all([
    fetchAsset(mobileLayout ? 'poster-mobile.ttf' : 'poster-common.ttf', 'arrayBuffer'),
    fetchAsset('seal-Alpha.json', 'json'),
    fetchAsset('seal-Beta.json', 'json'),
    loadScript('pdf-lib.min.js'),
    loadScript('fontkit.min.js'),
  ]);
  const font = new Uint8Array(fontBuffer);
  typeface = getFont(font);
  assets = { font, seals: { Alpha, Beta } };
  updateExportButton();
  setStatus('');
  addPreviewFont(fontBuffer);
  render();
}

async function loadExtraFont(filename) {
  if (!extraFonts.has(filename)) {
    const buffer = await fetchAsset(filename, 'arrayBuffer', 90000);
    const font = new Uint8Array(buffer);
    const selected = { font, typeface: getFont(font) };
    extraFonts.set(filename, selected);
    if (!mobileLayout) {
      previewTypeface = selected.typeface;
      addPreviewFont(buffer);
      render();
    }
  }
  return extraFonts.get(filename);
}

function preparePoster() {
  if (assets) return Promise.resolve(true);
  if (assetLoad) return assetLoad;
  const retry = byId('retry-assets');
  retry.hidden = true;
  setStatus(mobileLayout ? '正在后台准备排版，可先填写讲座信息。' : '正在加载常用排版资源，可先继续填表。');
  assetLoad = loadAssets().then(() => true).catch(error => {
    console.error(error);
    setStatus('排版资源未能加载，请点「重试加载」。已填写的信息会保留。');
    retry.hidden = false;
    return false;
  }).finally(() => { assetLoad = undefined; });
  return assetLoad;
}

async function acceptPhoto(file) {
  const myEpoch = ++photoEpoch;
  const url = URL.createObjectURL(file);
  try {
    if (file.size > 35 * 1024 * 1024) throw new Error('照片文件过大，请使用 35 MB 以内的照片。');
    const img = new Image();
    const loaded = new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('无法读取照片，请上传 JPG、PNG 或 WebP。'));
    });
    img.src = url;
    await loaded;
    if (myEpoch !== photoEpoch) return;
    const ratio = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    showPhoto(canvas.toDataURL('image/jpeg', .93), file.name);
    changed();
  } catch (error) {
    setStatus(error.message);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function filename(data) {
  const name = data.title.replace(/[\\/:*?"<>|\n]+/g, ' ').slice(0, 48);
  return `生态与进化-${data.series}-第${data.issue}讲-${name}-A1.pdf`;
}

async function generate(event) {
  event.preventDefault();
  if (!approvalStepComplete() || exportButton.disabled) return;
  const data = snapshot();
  const firstBlank = inputs.find(field => field.required && !field.value.trim());
  if (firstBlank) {
    firstBlank.setCustomValidity('请填写此项。');
    firstBlank.reportValidity();
    firstBlank.setCustomValidity('');
    return;
  }
  if (!data.photo) {
    showPhoto('', '请上传报告人照片后再生成 PDF。支持 JPG、PNG 或 WebP。');
    byId('photo-button').focus();
    return;
  }
  if (!data.organizers) data.organizers = defaults.organizers;
  const approved = approval;
  const comparison = compareApproval(data, approved);
  const text = [
    ...Object.entries(data).filter(([key]) => key !== 'photo').map(([, value]) => value),
    approved.serial,
    ...comparison.changes.flatMap(change => [change.label, change.actual, change.expected]),
    ...comparison.additions,
  ].join(' ');
  generating = true;
  updateExportButton();
  exportButton.textContent = '正在生成…';
  setStatus('');
  try {
    if (!assets) {
      const ready = preparePoster();
      setStatus('正在准备排版并生成 PDF，请稍候。');
      if (!(await ready)) return;
    }
    let selected = { font: assets.font, typeface };
    const fallbacks = mobileLayout ? ['poster-common.ttf', 'poster.ttf'] : ['poster.ttf'];
    for (const filename of fallbacks) {
      if (!selected.typeface.missing(text).length) break;
      setStatus('发现常用字库以外的字符，正在补充字库…');
      try {
        selected = await loadExtraFont(filename);
      } catch (error) {
        console.error(error);
        setStatus('补充字库加载失败，请再次点击「生成三页 PDF」重试。');
        return;
      }
    }

    const missing = selected.typeface.missing(text);
    if (missing.length) {
      setStatus('排版字体缺少这些字符，请替换后再生成：' + missing.slice(0, 15).join(' '));
      return;
    }
    const layout = makePoster(data, selected.typeface.measure);
    reportLayout(layout);
    if (layout.problems.length) return;
    setStatus('');
    const bytes = await exportPoster(data, layout, { ...assets, font: selected.font }, {
      ...approved,
      comparison,
    });
    const name = filename(data);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const links = onMobile ? await createMobilePdfLinks(blob, name).catch(() => null) : null;
    const current = snapshot();
    if (!current.organizers) current.organizers = defaults.organizers;
    if (!approvalStepComplete() || approval !== approved || JSON.stringify(current) !== JSON.stringify(data)) {
      links?.dispose();
      return;
    }
    releasePdf();
    pdfLinks = links;
    previousUrl = links?.download || URL.createObjectURL(blob);
    const download = byId('download');
    download.href = previousUrl;
    // Use a normal navigation so the service worker can serve the attachment.
    if (links) download.removeAttribute('download');
    else download.download = name;
    if (!mobileLayout) byId('open-pdf').href = links?.inline || previousUrl;
    byId('wechat-help').hidden = !fromWeChat;
    byId('continue').hidden = !fromWeChat;
    byId('success').textContent = mobileLayout
      ? 'PDF 已生成，请下载后打开检查。'
      : 'PDF 已生成，可以下载。';
    result.hidden = false;
    byId('share').hidden = true;
    if (typeof File === 'function' && typeof navigator.canShare === 'function') {
      try {
        exported = new File([blob], name, { type: blob.type });
        byId('share').hidden = !navigator.canShare({ files: [exported] });
      } catch {
        exported = undefined;
      }
    }
    updateWorkflow();
    result.scrollIntoView({ block: 'nearest' });
  } catch (error) {
    console.error(error);
    setStatus('PDF 生成失败，请重试。');
  } finally {
    generating = false;
    updateExportButton();
    exportButton.textContent = '生成三页 PDF';
  }
}

function draftURL() {
  const { photo: _photo, ...data } = snapshot();
  const payload = btoa(Array.from(new TextEncoder().encode(JSON.stringify(data)), n => String.fromCharCode(n)).join(''));
  const url = new URL(location.href);
  url.hash = 'draft=' + payload;
  return url.href;
}

async function copyDraft() {
  const url = draftURL();
  try {
    await navigator.clipboard.writeText(url);
    byId('success').textContent = '已复制文字草稿链接，请粘贴到浏览器地址栏。';
  } catch {
    window.prompt('请复制链接并粘贴到浏览器地址栏。', url);
  }
}

form.addEventListener('input', changed);
form.addEventListener('submit', generate);
form.addEventListener('invalid', () => {
  const fields = [...inputs, ...timePickers.map(picker => picker.select)];
  const labels = fields.filter(field => !field.validity.valid)
    .map(field => field.labels?.[0]?.textContent.trim()).filter(Boolean);
  const unique = [...new Set(labels)];
  if (unique.length) setStatus('请检查这些字段：' + unique.join('、') + '。');
}, true);
byId('photo').addEventListener('change', event => {
  const file = event.target.files[0];
  if (file) acceptPhoto(file);
});
byId('remove-photo').addEventListener('click', () => {
  ++photoEpoch;
  byId('photo').value = '';
  showPhoto('', '请上传报告人照片。支持 JPG、PNG 或 WebP。');
  changed();
});
function gateStatus(message, ok = false) {
  const box = byId('approval-status');
  box.hidden = !message;
  box.textContent = message;
  box.dataset.ok = String(ok);
}

function readApprovalFile(file) {
  if (file.size > 16 * 1024 * 1024) throw new Error('审批表文件超过 16 MB，请上传系统导出的原始 PDF。');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const failed = () => reject(new Error('无法从设备读取该文件。请先将审批表保存到手机的「文件」中，再重新选择。'));
    reader.onerror = failed;
    reader.onabort = failed;
    reader.onload = () => {
      if (!(reader.result instanceof ArrayBuffer)) {
        failed();
        return;
      }
      const bytes = new Uint8Array(reader.result);
      const signature = new TextDecoder().decode(bytes.subarray(0, 1024));
      if (signature.includes('%PDF-')) resolve(bytes);
      else reject(new Error('文件内容无法识别为 PDF。请重新下载学校系统导出的审批表原件。'));
    };
    reader.readAsArrayBuffer(file);
  });
}

async function acceptApproval(file) {
  const attempt = ++approvalEpoch;
  const retry = byId('retry-approval');
  retry.hidden = true;
  approvalToRetry = undefined;
  approval = undefined;
  manualPoster = false;
  byId('issue-suggestion').hidden = true;
  byId('manual-poster').hidden = false;
  byId('approval-prefill').hidden = true;
  byId('approval-button').textContent = '更换审批表 PDF';
  changed();
  gateStatus('正在读取审批表…');
  try {
    const verified = await verifyApproval(await readApprovalFile(file));
    if (attempt !== approvalEpoch) return;
    const approvedFields = Object.fromEntries(Object.entries(verified.fields).filter(([, value]) => value));
    const [date] = verified.dates;
    const reportDate = date?.[0] ? date.map((part, i) => String(part).padStart(i === 0 ? 4 : 2, '0')).join('-') : '';
    const [startTime = '', endTime = ''] = verified.clocks;
    populate({ ...defaults, ...approvedFields, reportDate, startTime, endTime, ...pendingDraft }, verified.photo);
    pendingDraft = undefined;
    approval = verified;
    updateWorkflow(true);
    preparePoster();
    const summary = byId('approval-prefill');
    const parts = ['已自动填入审批表里的可识别字段，请补充空白项。'];
    if (!verified.photo && !photo) parts.push('请在海报正文中上传报告人照片。');
    if (verified.dates.length && verified.clocks.length < 2) parts.push('请补充审批表未列明的开始或结束时间。');
    if (verified.topicSummary && !verified.fields.abstract) parts.push('审批表的讲座内容供填写摘要时参考：' + verified.topicSummary);
    summary.textContent = parts.join(' ');
    summary.hidden = false;
    gateStatus('已找到「主办单位终审意见」栏' + (verified.serial ? '，流水号 ' + verified.serial : '') + '。', true);
    suggestLectureNumber(attempt);
  } catch (error) {
    if (attempt !== approvalEpoch) return;
    approval = undefined;
    updateWorkflow();
    const message = error.message && /[\u4e00-\u9fff]/.test(error.message)
      ? error.message : '当前浏览器无法完成审批表读取。请尝试用系统浏览器打开此网页。';
    gateStatus(message);
    if (error.name === 'PdfReaderUnavailableError') {
      approvalToRetry = file;
      retry.hidden = false;
    }
    if (error.name === 'MissingFinalOpinionFieldError') {
      const dialog = byId('approval-incomplete');
      if (typeof dialog.showModal !== 'function') window.alert(message);
      else if (!dialog.open) dialog.showModal();
    }
    byId('approval-button').textContent = '上传审批表 PDF';
  }
}

confirmApplication.addEventListener('change', () => {
  updateWorkflow(true);
  if (confirmApplication.checked && !mobileLayout) preparePoster();
});

byId('retry-approval').addEventListener('click', () => {
  if (approvalToRetry && confirmApplication.checked) acceptApproval(approvalToRetry);
});

byId('manual-poster').addEventListener('click', event => {
  if (!approvalStepComplete()) return;
  manualPoster = true;
  event.currentTarget.hidden = true;
  updateWorkflow(true);
});

byId('approval-pdf').addEventListener('change', async event => {
  const input = event.target;
  const file = input.files[0];
  if (file && confirmApplication.checked) await acceptApproval(file);
  input.value = '';
});

document.querySelectorAll('label[tabindex]').forEach(label => {
  label.addEventListener('keydown', event => {
    if (![' ', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    byId(label.htmlFor).click();
  });
});
byId('share').addEventListener('click', async () => {
  if (!exported) return;
  try {
    await navigator.share({ files: [exported] });
  } catch (error) {
    if (error.name !== 'AbortError') {
      byId('success').textContent = mobileLayout
        ? '系统分享未完成，请试用下载 PDF。'
        : '系统分享未完成，请试用下载或预览 PDF。';
    }
  }
});
byId('continue').addEventListener('click', copyDraft);
byId('retry-assets').addEventListener('click', preparePoster);

const reviewEmail = byId('review-email');
const reviewSubject = '生态与进化系列讲座海报审核';
const reviewBody = [
  '杨弦老师、姚宇鹏老师，您好！',
  '',
  '随信附上本次生态与进化系列讲座的海报和审批表，烦请两位老师审核。',
  '请杨弦老师重点审核主讲人和主持人的身份及讲座内容。',
  '请姚宇鹏老师重点审核讲座期数和海报排版。',
  '',
  '谢谢！',
].join('\r\n');
reviewEmail.href += '?subject=' + encodeURIComponent(reviewSubject) + '&body=' + encodeURIComponent(reviewBody);

if (location.hash.startsWith('#draft=')) {
  try {
    const decoded = Uint8Array.from(atob(location.hash.slice(7)), c => c.charCodeAt(0));
    pendingDraft = JSON.parse(new TextDecoder().decode(decoded));
    gateStatus('已读取文字草稿。请重新上传该场讲座的审批表 PDF。');
    history.replaceState(null, '', location.pathname + location.search);
  } catch (error) {
    gateStatus('无法读取文字草稿链接。');
  }
}

updateWorkflow();

if (onMobile) prepareMobileDownloads();
