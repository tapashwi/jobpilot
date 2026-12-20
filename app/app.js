/**
 * app.js — the browser front end.
 *
 * All logic lives in engine.js, which is GENERATED from the packages the tests
 * exercise. Nothing here decides anything; it reads inputs, calls the engine
 * and renders. That separation is why the shipped behaviour cannot drift from
 * the tested behaviour.
 */
(function () {
  'use strict';

  var JP = window.JobPilot;
  var $ = function (s) { return document.querySelector(s); };
  var STORE = 'jobpilot.profile.v1';

  /* ------------------------------------------------------------------ tabs */

  var tabs = [].slice.call(document.querySelectorAll('[role=tab]'));

  function selectTab(tab) {
    tabs.forEach(function (t) {
      var selected = t === tab;
      t.setAttribute('aria-selected', String(selected));
      // Toggle the property, not a style rule: the page's own
      // `[role=tabpanel][hidden]{display:none!important}` needs the attribute,
      // and setting display directly would be overridden by it.
      document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
    });
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { selectTab(t); });
    t.addEventListener('keydown', function (e) {
      var i = tabs.indexOf(t);
      if (e.key === 'ArrowRight') { selectTab(tabs[(i + 1) % tabs.length]); tabs[(i + 1) % tabs.length].focus(); }
      if (e.key === 'ArrowLeft') { var p = (i - 1 + tabs.length) % tabs.length; selectTab(tabs[p]); tabs[p].focus(); }
    });
  });

  /* --------------------------------------------------------------- helpers */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /** Render [bracketed blanks] as visible marks the eye cannot skip over. */
  function withGaps(text) {
    return esc(text).replace(/\[([^\]]+)\]/g, function (_, inner) {
      return '<mark>' + inner + '</mark>';
    });
  }

  function list(items, cls) {
    if (!items || !items.length) return '';
    return '<div class="chips">' + items.map(function (i) {
      return '<span class="chip ' + (cls || '') + '">' + esc(i) + '</span>';
    }).join('') + '</div>';
  }

  function num(el) {
    var v = Number($(el).value);
    return Number.isFinite(v) && $(el).value !== '' ? v : null;
  }

  function copyText(text, btn) {
    var label = btn.textContent;
    navigator.clipboard.writeText(text).then(function () {
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = label; }, 1400);
    }, function () {
      btn.textContent = 'Press Ctrl+C';
    });
  }

  function flashButton(btn, msg) {
    var label = btn.textContent;
    btn.textContent = msg;
    setTimeout(function () { btn.textContent = label; }, 1500);
  }

  function slugify(s, fallback) {
    var slug = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug ? slug.slice(0, 60) : fallback;
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function downloadTextFile(text, filename, btn) {
    if (!text) { flashButton(btn, 'Draft first'); return; }
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), filename);
    flashButton(btn, 'Downloaded');
  }

  function textToDocHtml(text, title) {
    var body = String(text).replace(/\r\n?/g, '\n').split(/\n{2,}/).map(function (para) {
      return '<p>' + esc(para).replace(/\n/g, '<br>') + '</p>';
    }).join('\n');
    return '<!doctype html>\n' +
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" ' +
      'xmlns:w="urn:schemas-microsoft-com:office:word" ' +
      'xmlns="http://www.w3.org/TR/REC-html40">\n' +
      '<head><meta charset="utf-8"><title>' + esc(title) + '</title>' +
      '<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111;}' +
      'p{margin:0 0 10pt;}</style></head>\n' +
      '<body>\n' + body + '\n</body></html>';
  }

  function downloadDocFile(text, filename, title, btn) {
    if (!text) { flashButton(btn, 'Draft first'); return; }
    var html = textToDocHtml(text, title);
    downloadBlob(new Blob([html], { type: 'application/msword;charset=utf-8' }), filename);
    flashButton(btn, 'Downloaded');
  }

  /* ---------------------------------------------- local resume file reader */

  var PDF_COMPRESSED_NOTICE = 'This PDF uses compressed streams \u2014 press Ctrl+A then Ctrl+C in your PDF viewer and paste below (nothing is uploaded).';

  function cleanExtractedText(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  var WIN1252_MAP = {
    0x80: '\u20ac', 0x82: '\u201a', 0x83: '\u0192', 0x84: '\u201e', 0x85: '\u2026',
    0x86: '\u2020', 0x87: '\u2021', 0x88: '\u02c6', 0x89: '\u2030', 0x8a: '\u0160',
    0x8b: '\u2039', 0x8c: '\u0152', 0x8e: '\u017d', 0x91: '\u2018', 0x92: '\u2019',
    0x93: '\u201c', 0x94: '\u201d', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
    0x98: '\u02dc', 0x99: '\u2122', 0x9a: '\u0161', 0x9b: '\u203a', 0x9c: '\u0153',
    0x9e: '\u017e', 0x9f: '\u0178'
  };

  var RTF_SKIP_DEST = {
    fonttbl: 1, colortbl: 1, stylesheet: 1, info: 1, pict: 1,
    listtable: 1, listoverridetable: 1, revtbl: 1, rsidtbl: 1, xmlnstbl: 1,
    themedata: 1, colorschememapping: 1, datastore: 1, latentstyles: 1,
    generator: 1, mmathPr: 1, header: 1, footer: 1, headerl: 1, headerr: 1,
    footerl: 1, footerr: 1, headerf: 1, footerf: 1, fldinst: 1, object: 1,
    bkmkstart: 1, bkmkend: 1, pntxtb: 1, pntxta: 1, operator: 1, creatim: 1,
    revtim: 1, printim: 1, title: 1, author: 1, company: 1, category: 1,
    keywords: 1, comment: 1, doccomm: 1
  };

  function rtfToText(raw) {
    var s = String(raw || '');
    var out = '';
    var depth = 0;
    var skipDepth = 0;
    var uc = 1;
    var ucStack = [];
    var i = 0;
    var len = s.length;

    while (i < len) {
      var ch = s[i];
      if (ch === '{') {
        depth++;
        ucStack.push(uc);
        if (!skipDepth) {
          var ahead = s.slice(i + 1, i + 32);
          if (ahead.slice(0, 2) === '\\*') {
            skipDepth = depth;
          } else {
            var m = ahead.match(/^\\([a-zA-Z]+)/);
            if (m && RTF_SKIP_DEST[m[1]]) skipDepth = depth;
          }
        }
        i++;
        continue;
      }
      if (ch === '}') {
        if (skipDepth === depth) skipDepth = 0;
        if (depth > 0) depth--;
        if (ucStack.length) uc = ucStack.pop();
        i++;
        continue;
      }
      if (ch === '\\') {
        i++;
        if (i >= len) break;
        var next = s[i];
        if (next === '\\' || next === '{' || next === '}') {
          if (!skipDepth) out += next;
          i++;
          continue;
        }
        if (next === '\r' || next === '\n') {
          if (!skipDepth) out += '\n';
          if (next === '\r' && s[i + 1] === '\n') i++;
          i++;
          continue;
        }
        if (next === "'") {
          var hex = s.slice(i + 1, i + 3);
          if (/^[0-9a-fA-F]{2}$/.test(hex)) {
            if (!skipDepth) {
              var code = parseInt(hex, 16);
              out += WIN1252_MAP[code] || String.fromCharCode(code);
            }
            i += 3;
            continue;
          }
        }
        if (next === '~') { if (!skipDepth) out += ' '; i++; continue; }
        if (next === '_') { if (!skipDepth) out += '-'; i++; continue; }
        if (next === '-') { i++; continue; }

        var wm = s.slice(i).match(/^([a-zA-Z]+)(-?\d+)? ?/);
        if (wm) {
          var word = wm[1];
          var param = wm[2] !== undefined ? parseInt(wm[2], 10) : null;
          i += wm[0].length;
          if (!skipDepth) {
            if (word === 'par' || word === 'line' || word === 'row' || word === 'sect' || word === 'page') {
              out += '\n';
            } else if (word === 'tab' || word === 'cell') {
              out += '\t';
            } else if (word === 'emdash') { out += '\u2014'; }
            else if (word === 'endash') { out += '\u2013'; }
            else if (word === 'bullet') { out += '\u2022'; }
            else if (word === 'lquote') { out += '\u2018'; }
            else if (word === 'rquote') { out += '\u2019'; }
            else if (word === 'ldblquote') { out += '\u201c'; }
            else if (word === 'rdblquote') { out += '\u201d'; }
            else if (word === 'enspace' || word === 'emspace' || word === 'qmspace') { out += ' '; }
            else if (word === 'uc' && param !== null) { uc = Math.max(0, param); }
            else if (word === 'u' && param !== null) {
              var cp = param < 0 ? param + 65536 : param;
              out += String.fromCharCode(cp);
              var toSkip = uc;
              while (toSkip > 0 && i < len) {
                if (s[i] === '\\' && s[i + 1] === "'" && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 2, i + 4))) {
                  i += 4;
                } else if (s[i] === '\\' && i + 1 < len) {
                  i += 2;
                } else {
                  i += 1;
                }
                toSkip--;
              }
            }
          }
          continue;
        }
        i++;
        continue;
      }
      if (ch === '\r' || ch === '\n') { i++; continue; }
      if (!skipDepth) out += ch;
      i++;
    }
    return cleanExtractedText(out);
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new Error('Your browser does not support built-in ZIP decompression. Paste your resume text below instead.'));
    }
    var ds = new DecompressionStream('deflate-raw');
    var writer = ds.writable.getWriter();
    var readPromise = new Response(ds.readable).arrayBuffer();
    var writePromise = writer.write(bytes).then(function () { return writer.close(); });
    return Promise.all([readPromise, writePromise]).then(function (res) {
      return new Uint8Array(res[0]);
    });
  }

  function extractDocxText(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var view = new DataView(arrayBuffer);
    var decoder = new TextDecoder('utf-8');

    // Locate End of Central Directory (0x06054b50)
    var minOff = Math.max(0, bytes.length - 65557);
    var eocd = -1;
    for (var i = bytes.length - 22; i >= minOff; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) {
      return Promise.reject(new Error('This file does not look like a valid .docx archive.'));
    }

    var cdCount = view.getUint16(eocd + 10, true);
    var cdOffset = view.getUint32(eocd + 16, true);
    var target = null;
    var pos = cdOffset;

    for (var e = 0; e < cdCount && pos + 46 <= bytes.length; e++) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      var method = view.getUint16(pos + 10, true);
      var compSize = view.getUint32(pos + 20, true);
      var nameLen = view.getUint16(pos + 28, true);
      var extraLen = view.getUint16(pos + 30, true);
      var commentLen = view.getUint16(pos + 32, true);
      var localOffset = view.getUint32(pos + 42, true);
      if (pos + 46 + nameLen > bytes.length) break;
      var name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      if (name.replace(/\\/g, '/').toLowerCase() === 'word/document.xml') {
        target = { method: method, compSize: compSize, localOffset: localOffset };
        break;
      }
      pos += 46 + nameLen + extraLen + commentLen;
    }

    if (!target) {
      return Promise.reject(new Error('Could not find word/document.xml inside this .docx file.'));
    }
    if (target.localOffset + 30 > bytes.length || view.getUint32(target.localOffset, true) !== 0x04034b50) {
      return Promise.reject(new Error('Corrupt local header for word/document.xml.'));
    }

    var localNameLen = view.getUint16(target.localOffset + 26, true);
    var localExtraLen = view.getUint16(target.localOffset + 28, true);
    var dataStart = target.localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + target.compSize > bytes.length) {
      return Promise.reject(new Error('Truncated .docx archive entry for word/document.xml.'));
    }
    var payload = bytes.subarray(dataStart, dataStart + target.compSize);

    var rawPromise;
    if (target.method === 0) {
      rawPromise = Promise.resolve(payload);
    } else if (target.method === 8) {
      rawPromise = inflateRaw(payload);
    } else {
      return Promise.reject(new Error('Unsupported ZIP compression method (' + target.method + ') in .docx file.'));
    }

    return rawPromise.then(function (xmlBytes) {
      var xmlText = decoder.decode(xmlBytes);
      var doc = new DOMParser().parseFromString(xmlText, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) {
        throw new Error('Could not parse word/document.xml.');
      }
      var chunks = [];
      function walk(node) {
        if (!node) return;
        if (node.nodeType !== 1) return;
        var ln = node.localName;
        if (ln === 'delText' || ln === 'instrText') return;
        if (ln === 't') { chunks.push(node.textContent || ''); return; }
        if (ln === 'tab') { chunks.push('\t'); return; }
        if (ln === 'br' || ln === 'cr') { chunks.push('\n'); return; }
        if (ln === 'p') {
          if (chunks.length && chunks[chunks.length - 1] !== '\n') chunks.push('\n');
          for (var c = 0; c < node.childNodes.length; c++) walk(node.childNodes[c]);
          if (chunks.length && chunks[chunks.length - 1] !== '\n') chunks.push('\n');
          return;
        }
        if (ln === 'tc') {
          for (var c2 = 0; c2 < node.childNodes.length; c2++) walk(node.childNodes[c2]);
          chunks.push('\t');
          return;
        }
        if (ln === 'tr') {
          for (var c3 = 0; c3 < node.childNodes.length; c3++) walk(node.childNodes[c3]);
          chunks.push('\n');
          return;
        }
        for (var k = 0; k < node.childNodes.length; k++) walk(node.childNodes[k]);
      }
      walk(doc.documentElement);
      return cleanExtractedText(chunks.join(''));
    });
  }

  function decodePdfLiteral(raw) {
    var out = '';
    var i = 0;
    while (i < raw.length) {
      var c = raw[i];
      if (c === '\\') {
        i++;
        if (i >= raw.length) break;
        var n = raw[i];
        if (n === 'n') { out += '\n'; i++; }
        else if (n === 'r') { out += '\r'; i++; }
        else if (n === 't') { out += '\t'; i++; }
        else if (n === 'b') { out += '\b'; i++; }
        else if (n === 'f') { out += '\f'; i++; }
        else if (n === '\r') { if (raw[i + 1] === '\n') i++; i++; }
        else if (n === '\n') { i++; }
        else if (n >= '0' && n <= '7') {
          var oct = n;
          if (raw[i + 1] >= '0' && raw[i + 1] <= '7') { oct += raw[i + 1]; i++; }
          if (raw[i + 1] >= '0' && raw[i + 1] <= '7') { oct += raw[i + 1]; i++; }
          out += String.fromCharCode(parseInt(oct, 8) & 0xff);
          i++;
        } else {
          out += n;
          i++;
        }
      } else {
        out += c;
        i++;
      }
    }
    return out;
  }

  function extractPdfTextFromContent(content) {
    var out = '';
    var btRe = /BT[\s\r\n]([\s\S]*?)ET/g;
    var bm;
    while ((bm = btRe.exec(content)) !== null) {
      var block = bm[1];
      var i = 0;
      var len = block.length;
      while (i < len) {
        var ch = block[i];
        if (ch === '(') {
          var depth = 1;
          var start = ++i;
          while (i < len && depth > 0) {
            if (block[i] === '\\') { i += 2; continue; }
            if (block[i] === '(') depth++;
            else if (block[i] === ')') depth--;
            i++;
          }
          var lit = block.slice(start, i - 1);
          var after = block.slice(i, i + 12).match(/^\s*(Tj|'|"|TJ)/);
          if (after) out += decodePdfLiteral(lit);
          if (after && (after[1] === "'" || after[1] === '"')) out += '\n';
          continue;
        }
        if (ch === '[') {
          var arrStart = ++i;
          var arrDepth = 1;
          while (i < len && arrDepth > 0) {
            if (block[i] === '(') {
              var pd = 1; i++;
              while (i < len && pd > 0) {
                if (block[i] === '\\') { i += 2; continue; }
                if (block[i] === '(') pd++;
                else if (block[i] === ')') pd--;
                i++;
              }
              continue;
            }
            if (block[i] === '[') arrDepth++;
            else if (block[i] === ']') arrDepth--;
            i++;
          }
          var arrBody = block.slice(arrStart, i - 1);
          if (/^\s*TJ/.test(block.slice(i, i + 12))) {
            var j = 0;
            while (j < arrBody.length) {
              if (arrBody[j] === '(') {
                var sStart = ++j;
                var sd = 1;
                while (j < arrBody.length && sd > 0) {
                  if (arrBody[j] === '\\') { j += 2; continue; }
                  if (arrBody[j] === '(') sd++;
                  else if (arrBody[j] === ')') sd--;
                  j++;
                }
                out += decodePdfLiteral(arrBody.slice(sStart, j - 1));
              } else {
                var nm = arrBody.slice(j).match(/^(-?\d+(?:\.\d+)?)/);
                if (nm) {
                  if (parseFloat(nm[1]) < -120) out += ' ';
                  j += nm[0].length;
                } else {
                  j++;
                }
              }
            }
          }
          continue;
        }
        var opm = block.slice(i).match(/^(Td|TD|T\*|Tm)(?=[\s\r\n]|$)/);
        if (opm && (i === 0 || /[\s\r\n]/.test(block[i - 1]))) {
          if (out && out[out.length - 1] !== '\n') out += '\n';
          i += opm[0].length;
          continue;
        }
        i++;
      }
      if (out && out[out.length - 1] !== '\n') out += '\n';
    }
    return cleanExtractedText(out);
  }

  function extractPdfText(arrayBuffer) {
    var decoder = new TextDecoder('latin1');
    var raw = decoder.decode(new Uint8Array(arrayBuffer));
    var sawCompressed = false;
    var parts = [];
    var streamRe = /stream\r?\n/g;
    var m;
    while ((m = streamRe.exec(raw)) !== null) {
      var headerStart = Math.max(0, m.index - 2048);
      var dictSlice = raw.slice(headerStart, m.index);
      var dictStart = dictSlice.lastIndexOf('<<');
      var dict = dictStart >= 0 ? dictSlice.slice(dictStart) : '';
      var endIdx = raw.indexOf('endstream', streamRe.lastIndex);
      if (endIdx === -1) break;
      var body = raw.slice(streamRe.lastIndex, endIdx);
      streamRe.lastIndex = endIdx + 9;
      if (/\/Filter\b/.test(dict)) { sawCompressed = true; continue; }
      if (/BT[\s\r\n]/.test(body) && /ET/.test(body)) {
        var piece = extractPdfTextFromContent(body);
        if (piece) parts.push(piece);
      }
    }
    var text = cleanExtractedText(parts.join('\n\n'));
    var printable = text.replace(/[^\x20-\x7e\r\n\t]/g, '');
    if (!text || printable.length < 20 || (printable.length / text.length) < 0.7) {
      return { text: '', notice: PDF_COMPRESSED_NOTICE };
    }
    return {
      text: text,
      partial: sawCompressed,
      notice: sawCompressed ? 'Note: some streams in this PDF were compressed and skipped — check the text below.' : ''
    };
  }

  function setFileStatus(msg, cls) {
    var el = $('#resumeFileStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'dropzone-status' + (cls ? ' ' + cls : '');
  }

  function applyExtractedResume(file, text, extraNotice, extraCls) {
    var resumeEl = $('#resume');
    resumeEl.value = text;
    resumeEl.dispatchEvent(new Event('input', { bubbles: true }));
    var base = 'Loaded ' + file.name + ' (' + text.length.toLocaleString() + ' chars)';
    setFileStatus(extraNotice ? base + ' — ' + extraNotice : base + '.', extraCls || 'ok');
  }

  function handleResumeFile(file) {
    if (!file) return;
    var name = file.name || 'resume';
    var extMatch = name.toLowerCase().match(/\.([a-z0-9]+)$/);
    var ext = extMatch ? extMatch[1] : '';

    if (ext === 'txt' || ext === 'md') {
      file.text().then(function (raw) {
        var text = cleanExtractedText(raw);
        if (!text) { setFileStatus(name + ' is empty.', 'warn'); return; }
        applyExtractedResume(file, text);
      }).catch(function () {
        setFileStatus('Could not read ' + name + '. Try pasting the text below.', 'err');
      });
      return;
    }

    if (ext === 'rtf') {
      file.text().then(function (raw) {
        var text = rtfToText(raw);
        if (!text) { setFileStatus('No readable text found in ' + name + '. Try pasting it below.', 'warn'); return; }
        applyExtractedResume(file, text);
      }).catch(function () {
        setFileStatus('Could not read ' + name + '. Try pasting the text below.', 'err');
      });
      return;
    }

    if (ext === 'docx') {
      setFileStatus('Reading ' + name + ' locally…', '');
      file.arrayBuffer().then(extractDocxText).then(function (text) {
        if (!text) { setFileStatus('No text found in ' + name + '. Try pasting it below.', 'warn'); return; }
        applyExtractedResume(file, text);
      }).catch(function (err) {
        setFileStatus((err && err.message ? err.message : 'Could not read ' + name + '.') + ' (Nothing was uploaded.)', 'err');
      });
      return;
    }

    if (ext === 'pdf') {
      setFileStatus('Checking ' + name + ' locally…', '');
      file.arrayBuffer().then(extractPdfText).then(function (res) {
        if (!res.text) {
          setFileStatus(res.notice || PDF_COMPRESSED_NOTICE, 'warn');
          return;
        }
        applyExtractedResume(file, res.text, res.notice, res.partial ? 'warn' : 'ok');
      }).catch(function () {
        setFileStatus(PDF_COMPRESSED_NOTICE, 'warn');
      });
      return;
    }

    setFileStatus('Unsupported file type ".' + (ext || '?') + '". Choose .txt, .md, .rtf, .docx or .pdf.', 'err');
  }

  /* --------------------------------------------------------------- profile */

  function profile() {
    return {
      name: $('#name').value.trim(),
      email: $('#email').value.trim(),
      phone: $('#phone').value.trim(),
      resumeText: $('#resume').value,
      skills: JP.extractSkills($('#resume').value),
      yearsExperience: num('#years'),
      minSalary: num('#minsal'),
      requiresRemote: $('#remote').checked,
      needsSponsorship: $('#sponsor').checked
    };
  }

  function saveProfile() {
    try {
      localStorage.setItem(STORE, JSON.stringify({
        name: $('#name').value, email: $('#email').value, phone: $('#phone').value,
        resume: $('#resume').value, years: $('#years').value, minsal: $('#minsal').value,
        remote: $('#remote').checked, sponsor: $('#sponsor').checked
      }));
      $('#profileState').textContent = 'Saved on this device.';
    } catch (e) {
      // Private windows and blocked site data both throw here. Say so — the
      // alternative is a Save button that silently does nothing.
      $('#profileState').textContent = 'This browser will not let the page store anything, so nothing was saved.';
    }
  }

  function loadProfile() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return;
      var d = JSON.parse(raw);
      $('#name').value = d.name || ''; $('#email').value = d.email || '';
      $('#phone').value = d.phone || ''; $('#resume').value = d.resume || '';
      $('#years').value = d.years || ''; $('#minsal').value = d.minsal || '';
      $('#remote').checked = !!d.remote; $('#sponsor').checked = !!d.sponsor;
      $('#profileState').textContent = 'Loaded from this device.';
    } catch (e) { /* nothing stored, or storage unreadable — start blank */ }
  }

  function needResume(outSel) {
    if ($('#resume').value.trim()) return false;
    $(outSel).innerHTML = '<div class="verdict block"><h2>No resume yet</h2>' +
      '<p>Paste your resume under <strong>Your profile</strong> first. Everything here is built ' +
      'from what is actually in it.</p></div>';
    return true;
  }

  /* ----------------------------------------------------------- check a job */

  function readJob(adSel, reqSel, yearsSel, minSel, maxSel) {
    var ad = $(adSel).value;
    var typed = reqSel && $(reqSel).value.trim();
    var parsed = JP.parseJobSkills(ad);
    return {
      adText: ad,
      requiredSkills: typed ? typed.split(',').map(function (s) { return s.trim(); }).filter(Boolean) : parsed.required,
      preferredSkills: typed ? [] : parsed.preferred,
      minYearsExperience: yearsSel ? num(yearsSel) : null,
      salaryMin: minSel ? num(minSel) : null,
      salaryMax: maxSel ? num(maxSel) : null
    };
  }

  function renderMatch(a) {
    var v = a.verdict;
    var cls = v.level === 'blocked' ? 'block' : v.level === 'strong' ? 'pass' : 'warn';
    var html = '<div class="verdict ' + cls + '"><h2>' + esc(v.headline) + '</h2><p>' + esc(v.advice) + '</p>';
    if (a.blockers.length) {
      html += '<ul class="blockers">' + a.blockers.map(function (b) {
        return '<li><strong>' + esc(b.reason) + '</strong><span>' + esc(b.detail || '') + '</span></li>';
      }).join('') + '</ul>';
    }
    html += '</div><div class="card">';
    html += '<h3>You have, and the ad asks for</h3>' + (list(a.skills.matchedRequired, 'have') || '<p class="note">Nothing overlaps.</p>');
    html += '<h3>The ad asks for, and you do not list</h3>' + (list(a.skills.missingRequired, 'miss') || '<p class="note">Nothing missing.</p>');
    if (a.skills.missingPreferred.length) {
      html += '<h3>Nice to have, and you do not list</h3>' + list(a.skills.missingPreferred);
      html += '<p class="note">These are preferences, not gates — they do not stop you applying.</p>';
    }
    html += '</div>';
    return html;
  }

  /**
   * Where the job is, said plainly and before anything else.
   *
   * The skills verdict answers "could I do this job" and says nothing at all
   * about whether you could take it. A Melbourne hybrid role scored as a match
   * for someone in Darwin, with two days a week in an office 3,000km away
   * going entirely unmentioned. That is not a detail to leave to the reader —
   * it is the first thing that decides the application, so it goes first.
   */
  function renderPlace(job, homeCity) {
    if (!job.location) return '';
    var r = JP.reachability(job, { homeCity: homeCity || null });
    var cls = r.kind === 'relocation' ? 'warn' : r.kind === 'out-of-country' ? 'block' : 'pass';
    var head = {
      local: 'Commutable',
      remote: 'Remote — reachable from anywhere',
      relocation: 'A move, not a commute',
      unstated: 'The ad does not say where you would actually work',
      'out-of-country': 'Outside Australia'
    }[r.kind] || 'Location';
    return '<div class="verdict ' + cls + '"><h2>' + esc(head) + '</h2><p>' + esc(r.note) + '</p></div>';
  }

  $('#go').addEventListener('click', function () {
    if (needResume('#matchOut')) return;
    var job = readJob('#job', '#jreq', '#jyears', '#jmin', '#jmax');
    job.location = $('#jloc').value.trim() || null;
    job.adText = $('#job').value;
    $('#matchOut').innerHTML = renderPlace(job, $('#jhome').value.trim()) +
      renderMatch(JP.assess(profile(), job));
  });
  $('#clearJob').addEventListener('click', function () {
    $('#job').value = ''; $('#matchOut').innerHTML = '';
  });

  /* ------------------------------------------------------------- ats check */

  function renderFindings(findings) {
    return findings.map(function (f) {
      return '<div class="finding ' + f.severity + '">' +
        '<h4><span class="sev ' + f.severity + '">' + f.severity + '</span>' + esc(f.title) + '</h4>' +
        '<p>' + esc(f.detail) + '</p>' +
        '<p class="fix"><strong>Fix:</strong> ' + esc(f.fix) + '</p></div>';
    }).join('');
  }

  $('#runAts').addEventListener('click', function () {
    if (needResume('#atsOut')) return;
    var r = JP.checkResume($('#resume').value, $('#atsJob').value || null);
    var c = r.counts;
    var html = '<div class="stats">' +
      '<div class="stat"><b>' + c.critical + '</b><span>critical</span></div>' +
      '<div class="stat"><b>' + c.warning + '</b><span>worth fixing</span></div>' +
      '<div class="stat"><b>' + c.info + '</b><span>minor</span></div>' +
      (r.coverage ? '<div class="stat"><b>' + r.coverage.present.length + '/' + r.coverage.total +
        '</b><span>ad keywords present</span></div>' : '') + '</div>';

    html += r.findings.length ? renderFindings(r.findings)
      : '<div class="verdict pass"><h2>Nothing to fix</h2><p>Every check passed.</p></div>';

    html += '<div class="card"><h3>What was checked</h3><ul class="src">' +
      r.checked.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') +
      '</ul><p class="note">There is deliberately no score out of a hundred. No such number ' +
      'exists: vendors do not publish one, Workday and Greenhouse rank differently from each ' +
      'other, and most systems do not auto-reject at all — a recruiter filters a search. Any ' +
      'tool showing you an "ATS score" invented it.</p></div>';
    $('#atsOut').innerHTML = html;
  });

  /* ----------------------------------------------------------- cover letter */

  var lastLetter = '';

  $('#runLetter').addEventListener('click', function () {
    if (needResume('#letterOut')) return;
    var parsed = JP.parseJobSkills($('#lJob').value);
    var r = JP.coverLetter(profile(), {
      title: $('#lTitle').value.trim() || null,
      company: $('#lCompany').value.trim() || null,
      hiringManager: $('#lManager').value.trim() || null,
      adText: $('#lJob').value,
      requiredSkills: parsed.required,
      preferredSkills: parsed.preferred
    }, {
      tone: $('#lTone').value,
      salutation: $('#lSalutation').value,
      whyThem: $('#lWhy').value.trim() || null
    });

    lastLetter = r.text;
    var badge = '<span class="readiness' + (r.gaps === 0 ? ' done' : '') + '">' + esc(r.readiness) + '</span>';
    var html = '<div class="card"><h3 style="margin-top:0">Draft' + badge + '</h3>' +
      '<div class="doc">' + withGaps(r.text) + '</div>' +
      '<p class="note" style="margin-top:.8rem">' + r.wordCount + ' words. ' +
      'The highlighted blanks are yours to fill — they are the parts no tool can know.</p></div>';

    // The tell scan. It runs on the finished draft rather than shaping it,
    // because "this reads like a person wrote it" is the sort of claim that is
    // easy to assert and turns out to be false — so it is shown as findings
    // the reader can check, not as a promise in the note above.
    var found = JP.tells(r.text);
    var beat = JP.rhythm(r.text);
    if (found.length) {
      html += '<div class="verdict warn"><h2>' + found.length +
        (found.length === 1 ? ' phrase reads' : ' phrases read') + ' as machine-written</h2>' +
        '<ul class="blockers">' + found.map(function (t) {
          return '<li><strong>' + esc(t.text) + '</strong><span>' + esc(t.why) + '</span></li>';
        }).join('') + '</ul>' +
        '<p>Rewrite each one in your own words. A recruiter reading fifty letters a day ' +
        'recognises these before finishing the sentence.</p></div>';
    } else {
      html += '<div class="verdict pass"><h2>Nothing reads as machine-written</h2>' +
        '<p>Checked against the cover-letter cliches and the generated-prose tells.' +
        (beat.sentences >= 3
          ? ' Sentence length runs ' + beat.min + '–' + beat.max + ' words across ' +
            beat.sentences + ' sentences.'
          : '') +
        '</p></div>';
    }

    if (r.sources.length) {
      html += '<div class="card"><h3 style="margin-top:0">Where each claim came from</h3><ul class="src">' +
        r.sources.map(function (s) {
          return '<li><strong>' + esc(s.skill) + '</strong> — “' + esc(s.quotedFrom) + '”' +
            (s.quantified ? '' : ' <em>(no number in this one)</em>') + '</li>';
        }).join('') + '</ul>' +
        '<p class="note">Every line above is already in your resume. Nothing was invented, which ' +
        'is why you can defend all of it in the interview.</p></div>';
    }
    if (r.unbackedRequired.length) {
      html += '<div class="verdict warn"><h2>Asked for, and not in your resume</h2>' +
        '<p>' + esc(r.unbackedRequired.join(', ')) + '</p></div>';
    }
    $('#letterOut').innerHTML = html;
  });

  $('#copyLetter').addEventListener('click', function () { copyText(lastLetter, this); });
  $('#downloadLetterTxt').addEventListener('click', function () {
    var stem = slugify(($('#lTitle').value || '') + ' ' + ($('#lCompany').value || ''), 'cover-letter');
    downloadTextFile(lastLetter, (stem === 'cover-letter' ? 'cover-letter' : 'cover-letter-' + stem) + '.txt', this);
  });
  $('#downloadLetterDoc').addEventListener('click', function () {
    var title = ($('#lTitle').value.trim() ? 'Cover Letter - ' + $('#lTitle').value.trim() : 'Cover Letter');
    var stem = slugify(($('#lTitle').value || '') + ' ' + ($('#lCompany').value || ''), 'cover-letter');
    downloadDocFile(lastLetter, (stem === 'cover-letter' ? 'cover-letter' : 'cover-letter-' + stem) + '.doc', title, this);
  });

  /* ------------------------------------------------------ selection criteria */

  var lastCriteria = '';

  $('#runCriteria').addEventListener('click', function () {
    if (needResume('#criteriaOut')) return;
    var r = JP.draftAll($('#cText').value, $('#resume').value, { length: $('#cLen').value });

    if (!r.responses.length) {
      $('#criteriaOut').innerHTML = '<div class="verdict block"><h2>No criteria found</h2><p>' +
        esc(r.note) + '</p></div>';
      return;
    }

    lastCriteria = r.responses.map(function (x, i) {
      return (i + 1) + '. ' + x.criterion + '\n\n' + x.text;
    }).join('\n\n\n');

    var html = '<div class="verdict warn"><h2>' + r.responses.length + ' criteria, ' +
      r.totalGaps + ' blanks to fill</h2><p>' + esc(r.note) + '</p></div>';

    html += r.responses.map(function (x, i) {
      return '<div class="card"><h3 style="margin-top:0">' + (i + 1) + '. ' + esc(x.criterion) + '</h3>' +
        '<p class="note">Aim for about ' + x.wordLimit + ' words. ' +
        (x.evidenceUsed ? 'Your own achievement is already in the Action.' :
          'Nothing in your resume matched this one — the Action is yours to write.') + '</p>' +
        '<div class="doc">' + withGaps(x.text) + '</div></div>';
    }).join('');

    if (r.unsupported.length) {
      html += '<div class="verdict warn"><h2>' + r.unsupported.length +
        ' criteria have no supporting evidence in your resume</h2>' +
        '<p>Those responses are scaffolds only. A panel scores each criterion on its own, so an ' +
        'unanswered one is a zero for that criterion rather than a slightly lower total.</p></div>';
    }
    $('#criteriaOut').innerHTML = html;
  });

  $('#copyCriteria').addEventListener('click', function () { copyText(lastCriteria, this); });
  $('#downloadCriteriaTxt').addEventListener('click', function () {
    downloadTextFile(lastCriteria, 'selection-criteria.txt', this);
  });

  /* ------------------------------------------------------------------ queue */

  var lastQueue = null;

  $('#runQueue').addEventListener('click', function () {
    if (needResume('#queueOut')) return;
    var ads = JP.splitAdvertisements($('#qBlob').value);
    if (!ads.length) {
      $('#queueOut').innerHTML = '<div class="verdict block"><h2>No advertisements found</h2>' +
        '<p>Paste one or more job ads, separated by a line of three dashes.</p></div>';
      return;
    }
    var q = JP.buildQueue(profile(), ads);
    lastQueue = q;
    var s = q.summary;

    var html = '<div class="stats">' +
      '<div class="stat"><b>' + s.total + '</b><span>advertisements</span></div>' +
      '<div class="stat"><b>' + s.ready + '</b><span>ready to send</span></div>' +
      '<div class="stat"><b>' + s.fixFirst + '</b><span>fix the resume first</span></div>' +
      '<div class="stat"><b>' + s.skipped + '</b><span>blocked</span></div>' +
      '<div class="stat"><b>' + s.totalGaps + '</b><span>blanks to fill</span></div></div>';

    if (q.sharedResumeFixes.length) {
      html += '<div class="verdict warn"><h2>Fix these once and every application improves</h2>' +
        '<ul class="blockers">' + q.sharedResumeFixes.map(function (f) {
          return '<li><strong>' + esc(f.title) + '</strong><span>Affects ' + f.affectsJobs +
            ' of these jobs. ' + esc(f.fix) + '</span></li>';
        }).join('') + '</ul></div>';
    }

    html += q.packs.map(function (p, i) {
      var t = p.job.title || 'Untitled role';
      var c = p.job.company ? ' — ' + p.job.company : '';
      var meta = p.recommendation === 'skip'
        ? 'Blocked: ' + p.why.join('; ')
        : (p.assessment.score !== null ? 'Fit ' + p.assessment.score + '/100. ' : '') +
          p.gapsToFill + ' blank' + (p.gapsToFill === 1 ? '' : 's') + ' to fill.';
      return '<div class="qrow ' + p.recommendation + '">' +
        '<div><h4>' + esc(t + c) + '</h4><div class="meta">' + esc(meta) + '</div></div>' +
        '<div>' + (p.documents
          ? '<button class="ghost" data-pack="' + i + '">Open pack</button>'
          : '<span class="chip miss">no documents</span>') + '</div></div>';
    }).join('');

    html += '<div class="card"><h3 style="margin-top:0">The last step is yours</h3>' +
      '<p class="note">JobPilot does not press submit on SEEK or Workday, and that is deliberate. ' +
      'Their terms prohibit automated submission and the enforcement is bot detection terminating ' +
      'the account — including your SEEK profile and every application already in flight. ' +
      'Workday\'s form widgets also ignore programmatic changes, so an automated submission there ' +
      'does not fail loudly; it sends a half-empty application and you find out by never hearing ' +
      'back. A submission cannot be undone. So everything up to the button is prepared here, and ' +
      'the button stays with the person whose name is on the application.</p></div>';

    html += '<div id="packOut"></div>';
    $('#queueOut').innerHTML = html;

    [].slice.call(document.querySelectorAll('[data-pack]')).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var p = q.packs[Number(btn.getAttribute('data-pack'))];
        var d = p.documents;
        var out = '<div class="card"><h3 style="margin-top:0">' +
          esc((p.job.title || 'Role') + (p.job.company ? ' — ' + p.job.company : '')) + '</h3>' +
          (p.job.url ? '<p class="src"><a href="' + esc(p.job.url) + '" rel="noopener">Open the advertisement</a></p>' : '') +
          '<div class="doc">' + withGaps(d.coverLetter.text) + '</div></div>';
        if (d.atsCheck.findings.length) {
          out += '<div class="card"><h3 style="margin-top:0">Resume gaps for this one</h3>' +
            renderFindings(d.atsCheck.findings.slice(0, 5)) + '</div>';
        }
        if (d.selectionCriteria && d.selectionCriteria.responses.length) {
          out += '<div class="card"><h3 style="margin-top:0">Selection criteria</h3>' +
            d.selectionCriteria.responses.map(function (x, n) {
              return '<h4>' + (n + 1) + '. ' + esc(x.criterion) + '</h4><div class="doc">' +
                withGaps(x.text) + '</div>';
            }).join('') + '</div>';
        }
        $('#packOut').innerHTML = out;
        $('#packOut').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  });

  $('#exportQueue').addEventListener('click', function () {
    if (!lastQueue) return;
    copyText(JSON.stringify({
      generatedAt: new Date().toISOString(),
      summary: lastQueue.summary,
      jobs: lastQueue.packs.map(function (p) {
        return {
          title: p.job.title, company: p.job.company, url: p.job.url,
          recommendation: p.recommendation, why: p.why,
          score: p.assessment.score,
          coverLetter: p.documents ? p.documents.coverLetter.text : null
        };
      })
    }, null, 2), this);
  });


  /* --------------------------------------------------------- tailoring */

  $('#runTailor').addEventListener('click', function () {
    if (needResume('#tailorOut')) return;
    var parsed = JP.parseJobSkills($('#tJob').value);
    var r = JP.tailor(profile(), {
      adText: $('#tJob').value,
      requiredSkills: parsed.required,
      preferredSkills: parsed.preferred
    });

    if (!r.edits.length) {
      $('#tailorOut').innerHTML = '<div class="verdict pass"><h2>Nothing to change</h2><p>' +
        esc(r.note) + '</p></div>';
      return;
    }

    var html = '<div class="stats">' +
      '<div class="stat"><b>' + r.counts.critical + '</b><span>real gaps</span></div>' +
      '<div class="stat"><b>' + r.counts.high + '</b><span>worth doing</span></div>' +
      '<div class="stat"><b>' + r.counts.medium + '</b><span>if you have time</span></div></div>';

    html += r.edits.map(function (e) {
      var sev = e.severity === 'critical' ? 'critical' : e.severity === 'high' ? 'warning' : 'info';
      return '<div class="finding ' + sev + '">' +
        '<h4><span class="sev ' + sev + '">' + esc(e.kind) + '</span>' + esc(e.what) + '</h4>' +
        '<p>' + esc(e.why) + '</p>' +
        '<p class="fix"><strong>Do this:</strong> ' + esc(e.how) + '</p></div>';
    }).join('');

    html += '<div class="card"><p class="note">' + esc(r.note) + '</p></div>';
    $('#tailorOut').innerHTML = html;
  });

  /* ---------------------------------------------------- interview prep */

  var lastPrep = '';

  $('#runInterview').addEventListener('click', function () {
    if (needResume('#interviewOut')) return;
    var parsed = JP.parseJobSkills($('#iJob').value);
    var r = JP.prepare(profile(), {
      adText: $('#iJob').value,
      requiredSkills: parsed.required,
      preferredSkills: parsed.preferred
    });

    lastPrep = [
      'QUESTIONS I CANNOT YET ANSWER',
      r.unanswered.map(function (t) { return '- ' + t.question; }).join('\n') || '(none)',
      '', 'TECHNICAL',
      r.technical.map(function (t) {
        return '- ' + t.question + (t.evidence ? '\n  evidence: ' + t.evidence : '');
      }).join('\n'),
      '', 'BEHAVIOURAL',
      r.behavioural.map(function (b) { return '- ' + b.question; }).join('\n'),
      '', 'ASK THEM',
      r.questionsToAsk.map(function (q) { return '- ' + q.q; }).join('\n')
    ].join('\n');

    var cls = r.summary.withoutAnAnswer ? 'warn' : 'pass';
    var html = '<div class="verdict ' + cls + '"><h2>' + r.summary.total + ' likely questions, ' +
      r.summary.withoutAnAnswer + ' you cannot answer yet</h2><p>' + esc(r.summary.advice) + '</p></div>';

    if (r.unanswered.length) {
      html += '<div class="card"><h3 style="margin-top:0">Prepare these first</h3><ul class="blockers">' +
        r.unanswered.map(function (t) {
          return '<li><strong>' + esc(t.question) + '</strong><span>' +
            (t.required ? 'This is a stated requirement.' : 'Listed as preferred.') + '</span></li>';
        }).join('') + '</ul></div>';
    }

    html += '<div class="card"><h3 style="margin-top:0">Technical</h3><ul class="blockers">' +
      r.technical.map(function (t) {
        return '<li><strong>' + esc(t.question) + '</strong><span>' +
          (t.evidence ? 'Your answer is here: “' + esc(t.evidence) + '”' : 'Nothing in your resume answers this.') +
          '</span></li>';
      }).join('') + '</ul></div>';

    html += '<div class="card"><h3 style="margin-top:0">Behavioural</h3><ul class="blockers">' +
      r.behavioural.map(function (b) {
        return '<li><strong>' + esc(b.question) + '</strong>' +
          (b.prompt ? '<span>Think of ' + esc(b.prompt) + '.</span>' : '') + '</li>';
      }).join('') + '</ul></div>';

    html += '<div class="card"><h3 style="margin-top:0">Ask them</h3><ul class="blockers">' +
      r.questionsToAsk.map(function (q) {
        return '<li><strong>' + esc(q.q) + '</strong><span>' + esc(q.why) + '</span></li>';
      }).join('') + '</ul></div>';

    $('#interviewOut').innerHTML = html;
  });

  $('#copyPrep').addEventListener('click', function () { copyText(lastPrep, this); });

  /* ----------------------------------------------------------- follow up */

  var lastFollowup = '';

  $('#runFollowup').addEventListener('click', function () {
    var d = JP.draftFollowUp($('#fKind').value, profile(), {
      title: $('#fTitle').value.trim() || null,
      company: $('#fCompany').value.trim() || null,
      contact: $('#fContact').value.trim() || null
    });
    lastFollowup = 'Subject: ' + d.subject + '\n\n' + d.body;
    $('#followupOut').innerHTML =
      '<div class="card"><h3 style="margin-top:0">' + esc(d.label) + '</h3>' +
      '<p class="src"><strong>Subject:</strong> ' + withGaps(d.subject) + '</p>' +
      '<div class="doc">' + withGaps(d.body) + '</div>' +
      '<p class="note" style="margin-top:.8rem"><strong>When:</strong> ' + esc(d.note) + '</p></div>';
  });

  $('#copyFollowup').addEventListener('click', function () { copyText(lastFollowup, this); });


  /* ------------------------------------------------- screening answers */

  var ANSWER_STORE = 'jobpilot.answers.v1';

  function loadAnswers() {
    try { return JSON.parse(localStorage.getItem(ANSWER_STORE) || '{}'); }
    catch (e) { return {}; }
  }

  function renderAnswerFields() {
    var saved = loadAnswers();
    $('#answerFields').innerHTML = JP.STANDARD_ANSWERS.map(function (q) {
      var v = saved[q.key] === undefined ? '' : saved[q.key];
      var input = q.type === 'choice'
        ? '<select data-ans="' + q.key + '"><option value="">— not answered —</option>' +
          q.options.map(function (o) {
            return '<option' + (o === v ? ' selected' : '') + '>' + esc(o) + '</option>';
          }).join('') + '</select>'
        : '<input type="text" data-ans="' + q.key + '" value="' + esc(v) + '" placeholder="leave blank to be asked each time" />';
      return '<div style="margin-bottom:1rem">' +
        '<label>' + esc(q.question) + '</label>' + input +
        '<p class="note" style="margin-top:.4rem">' + esc(q.why) + '</p></div>';
    }).join('');
    renderAnswerState();
  }

  function currentAnswers() {
    var out = {};
    [].slice.call(document.querySelectorAll('[data-ans]')).forEach(function (el) {
      if (el.value !== '') out[el.getAttribute('data-ans')] = el.value;
    });
    return out;
  }

  function renderAnswerState() {
    var r = JP.answerReadiness(loadAnswers());
    $('#answersOut').innerHTML = '<div class="verdict ' + (r.ready ? 'pass' : 'warn') + '">' +
      '<h2>' + (r.ready ? 'Ready to run unattended' : 'Not ready to run unattended') + '</h2>' +
      '<p>' + esc(r.advice) + '</p></div>';
  }

  $('#saveAnswers').addEventListener('click', function () {
    try {
      localStorage.setItem(ANSWER_STORE, JSON.stringify(currentAnswers()));
      $('#answerState').textContent = 'Saved on this device.';
    } catch (e) {
      $('#answerState').textContent = 'This browser will not let the page store anything.';
    }
    renderAnswerState();
  });

  $('#exportAnswers').addEventListener('click', function () {
    copyText(JSON.stringify({ profile: profile(), answers: currentAnswers() }, null, 2), this);
  });

  renderAnswerFields();


  /* ------------------------------------------------------------ find jobs */

  var lastCampaign = null;

  $('#runFind').addEventListener('click', function () {
    if (needResume('#findOut')) return;
    var btn = this;
    var sources = [];
    $('#fCompanies').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean)
      .forEach(function (c) {
        sources.push({ source: 'greenhouse', company: c });
        sources.push({ source: 'lever', company: c });
      });
    if ($('#fRemote').checked) {
      sources.push({ source: 'arbeitnow' }, { source: 'remoteok' },
        { source: 'remotive', query: $('#fQuery').value.trim() || undefined });
    }
    if (!sources.length) {
      $('#findOut').innerHTML = '<div class="verdict block"><h2>Nowhere to look</h2>' +
        '<p>Name at least one company board, or tick the remote boards.</p></div>';
      return;
    }

    btn.disabled = true; btn.textContent = 'Searching…';
    $('#findOut').innerHTML = '<div class="card"><p class="note">Querying ' + sources.length +
      ' source' + (sources.length === 1 ? '' : 's') + '…</p></div>';

    JP.runCampaign(profile(), {
      sources: sources,
      query: $('#fQuery').value.trim() || undefined,
      titleMustMatch: $('#fTitleMatch').value.trim() || undefined,
      excludeTitle: $('#fExclude').value.trim() || undefined,
      dailyCap: num('#fCap') || undefined
    }).then(function (r) {
      lastCampaign = r;
      btn.disabled = false; btn.textContent = 'Search and gate';
      var s = r.summary;

      var html = '<div class="stats">' +
        '<div class="stat"><b>' + s.discovered + '</b><span>vacancies found</span></div>' +
        '<div class="stat"><b>' + s.queued + '</b><span>worth applying to</span></div>' +
        '<div class="stat"><b>' + s.rejected + '</b><span>failed a requirement</span></div>' +
        '<div class="stat"><b>' + s.byEmail + '</b><span>apply by email</span></div>' +
        '<div class="stat"><b>' + s.duplicatesAcrossSources + '</b><span>duplicates merged</span></div></div>';

      html += '<div class="verdict ' + (s.queued ? 'pass' : 'warn') + '"><h2>' +
        s.queued + ' of ' + s.discovered + ' are worth an application</h2><p>' + esc(r.advice) + '</p></div>';

      html += '<div class="card"><h3 style="margin-top:0">Where they came from</h3><ul class="src">' +
        r.sources.map(function (x) {
          return '<li><strong>' + esc(x.source) + '</strong> — ' +
            (x.ok ? x.count + ' jobs' : 'failed: ' + esc(x.error)) + '</li>';
        }).join('') + '</ul></div>';

      if (r.queue.length) {
        html += '<div class="card"><h3 style="margin-top:0">The queue, best fit first</h3>' +
          r.queue.map(function (q) {
            return '<div class="qrow ready"><div><h4>' +
              esc(q.job.title || 'Untitled') + (q.job.company ? ' — ' + esc(q.job.company) : '') +
              '</h4><div class="meta">' +
              (q.job.location ? esc(q.job.location) + ' · ' : '') +
              'fit ' + (q.assessment.score === null ? '—' : q.assessment.score) + '/100 · ' +
              (q.job.applyVia === 'email' ? 'apply by email to ' + esc(q.job.applyEmail) : 'apply on the web') +
              '</div></div><div><a class="chip have" href="' + esc(q.job.url) + '" target="_blank" rel="noopener">Open</a></div></div>';
          }).join('') + '</div>';
      }

      if (r.rejected.length) {
        html += '<div class="card"><h3 style="margin-top:0">Not queued, and why</h3>' +
          '<p class="note">Listed rather than hidden — if they all fail on the same requirement, ' +
          'that is the thing to fix.</p><ul class="blockers">' +
          r.rejected.slice(0, 25).map(function (x) {
            return '<li><strong>' + esc(x.job.title || 'Untitled') +
              (x.job.company ? ' — ' + esc(x.job.company) : '') +
              '</strong><span>' + esc(x.reason) + '</span></li>';
          }).join('') +
          (r.rejected.length > 25 ? '<li><span>… and ' + (r.rejected.length - 25) + ' more</span></li>' : '') +
          '</ul></div>';
      }

      $('#findOut').innerHTML = html;
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = 'Search and gate';
      $('#findOut').innerHTML = '<div class="verdict block"><h2>The search failed</h2><p>' +
        esc(String(e && e.message ? e.message : e)) + '</p></div>';
    });
  });

  $('#exportQueue2').addEventListener('click', function () {
    if (!lastCampaign) return;
    copyText(JSON.stringify({
      generatedAt: new Date().toISOString(),
      summary: lastCampaign.summary,
      queue: lastCampaign.queue.map(function (q) {
        return { title: q.job.title, company: q.job.company, url: q.job.url,
          applyVia: q.job.applyVia, applyEmail: q.job.applyEmail, score: q.assessment.score };
      })
    }, null, 2), this);
  });

  /* ------------------------------------------------------------------- boot */

  var resumeFileInput = $('#resumeFile');
  var resumeDropzone = $('#resumeDropzone');
  if (resumeFileInput) {
    resumeFileInput.addEventListener('change', function () {
      var f = resumeFileInput.files && resumeFileInput.files[0];
      if (f) handleResumeFile(f);
      resumeFileInput.value = '';
    });
  }
  if (resumeDropzone) {
    ['dragenter', 'dragover'].forEach(function (ev) {
      resumeDropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        resumeDropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      resumeDropzone.addEventListener(ev, function () {
        resumeDropzone.classList.remove('dragover');
      });
    });
    resumeDropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      resumeDropzone.classList.remove('dragover');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleResumeFile(f);
    });
  }

  $('#saveProfile').addEventListener('click', saveProfile);
  $('#clearProfile').addEventListener('click', function () {
    ['#name', '#email', '#phone', '#resume', '#years', '#minsal'].forEach(function (s) { $(s).value = ''; });
    $('#remote').checked = false; $('#sponsor').checked = false;
    if (resumeFileInput) resumeFileInput.value = '';
    setFileStatus('', '');
    try { localStorage.removeItem(STORE); } catch (e) { /* nothing to remove */ }
    $('#profileState').textContent = 'Cleared.';
  });

  loadProfile();
})();
