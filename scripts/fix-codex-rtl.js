#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MARKER = '/* RTL Codex Hebrew Fix (injected) */';
const DEFAULT_BLOCK_SIZE = 4 * 1024 * 1024;

function usage() {
  console.log([
    'ChatGPT/Codex RTL fix for Hebrew/Arabic chat rendering',
    '',
    'Usage:',
    '  node fix-codex-rtl.js --dry-run',
    '  node fix-codex-rtl.js --apply',
    '  node fix-codex-rtl.js --status',
    '  node fix-codex-rtl.js --restore',
    '',
    'Options:',
    '  --asar <path>   Patch a specific app.asar file',
    '  --help          Show this help',
  ].join('\n'));
}

function parseArgs(argv) {
  const args = new Map();
  const flags = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    if (arg === '--asar') {
      args.set(arg, argv[i + 1]);
      i += 1;
    } else {
      flags.add(arg);
    }
  }
  if (flags.has('--help')) {
    usage();
    process.exit(0);
  }
  const selected = ['--apply', '--dry-run', '--restore', '--status'].filter((flag) => flags.has(flag));
  if (selected.length > 1) {
    throw new Error(`Choose only one mode: ${selected.join(', ')}`);
  }
  const mode = selected[0] || '--dry-run';
  return {
    asarPath: args.get('--asar') || process.env.CODEX_RTL_ASAR || null,
    mode,
  };
}

function align4(value) {
  return (4 - (value % 4)) % 4;
}

function readAsar(asarPath) {
  const archive = fs.readFileSync(asarPath);
  const headerPickleSize = archive.readUInt32LE(4);
  const jsonLength = archive.readUInt32LE(12);
  const jsonStart = 16;
  const jsonEnd = jsonStart + jsonLength;
  const header = JSON.parse(archive.subarray(jsonStart, jsonEnd).toString('utf8'));
  return {
    archive,
    dataOffset: 8 + headerPickleSize,
    header,
  };
}

function createHeaderBuffer(header) {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const stringPayloadSize = 4 + json.length;
  const headerPayloadSize = stringPayloadSize + align4(stringPayloadSize);
  const headerPickle = Buffer.alloc(4 + headerPayloadSize);
  headerPickle.writeUInt32LE(headerPayloadSize, 0);
  headerPickle.writeUInt32LE(json.length, 4);
  json.copy(headerPickle, 8);

  const sizePickle = Buffer.alloc(8);
  sizePickle.writeUInt32LE(4, 0);
  sizePickle.writeUInt32LE(headerPickle.length, 4);

  return Buffer.concat([sizePickle, headerPickle]);
}

function walk(node, prefix, files) {
  if (!node.files) return;
  for (const [name, child] of Object.entries(node.files)) {
    const next = prefix ? `${prefix}/${name}` : name;
    if (child.files) {
      walk(child, next, files);
    } else {
      files.push({ path: next, node: child });
    }
  }
}

function getFiles(header) {
  const files = [];
  walk(header, '', files);
  return files;
}

function getPackedContent(asar, file) {
  if (file.node.offset == null) return null;
  const start = asar.dataOffset + Number(file.node.offset);
  const end = start + Number(file.node.size);
  return asar.archive.subarray(start, end);
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function integrityFor(buffer, existing) {
  const blockSize = existing?.blockSize || DEFAULT_BLOCK_SIZE;
  const blocks = [];
  for (let offset = 0; offset < buffer.length; offset += blockSize) {
    blocks.push(sha256(buffer.subarray(offset, Math.min(offset + blockSize, buffer.length))));
  }
  return {
    algorithm: 'SHA256',
    hash: sha256(buffer),
    blockSize,
    blocks,
  };
}

function findDesktopAppAsarCandidates() {
  const candidates = [];
  const explicitRoots = [
    process.env.ProgramW6432,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
  ].filter(Boolean);

  for (const root of explicitRoots) {
    const windowsApps = path.join(root, 'WindowsApps');
    try {
      for (const name of fs.readdirSync(windowsApps)) {
        if (!/^OpenAI\.(?:Codex|ChatGPT-Desktop)_/i.test(name)) continue;
        const candidate = path.join(windowsApps, name, 'app', 'resources', 'app.asar');
        if (fs.existsSync(candidate)) candidates.push(candidate);
      }
    } catch {
      // WindowsApps may be hidden or protected on some machines.
    }
  }

  const localRoots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'OpenAI'),
  ].filter(Boolean);

  for (const root of localRoots) {
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/codex|openai/i.test(entry.name)) continue;
        const stack = [path.join(root, entry.name)];
        while (stack.length > 0 && candidates.length < 20) {
          const dir = stack.pop();
          let children;
          try {
            children = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const child of children) {
            const childPath = path.join(dir, child.name);
            if (child.isDirectory()) stack.push(childPath);
            if (child.isFile() && child.name === 'app.asar') candidates.push(childPath);
          }
        }
      }
    } catch {
      // Ignore missing local installs.
    }
  }

  return Array.from(new Set(candidates))
    .map((candidate) => ({ candidate, mtime: fs.statSync(candidate).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
    .map((item) => item.candidate);
}

function locateAsar(explicitPath) {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (!fs.existsSync(resolved)) throw new Error(`app.asar not found: ${resolved}`);
    return resolved;
  }
  const candidates = findDesktopAppAsarCandidates();
  if (candidates.length === 0) {
    throw new Error('Could not locate the ChatGPT/Codex app.asar. Pass --asar <path>.');
  }
  return candidates[0];
}

function findTargetFile(asar, files) {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const index = byPath.get('webview/index.html');
  if (index) {
    const indexContent = getPackedContent(asar, index)?.toString('utf8') || '';
    const match = indexContent.match(/assets\/(app-main-[^"']+\.js)/);
    if (match) {
      const targetPath = `webview/assets/${match[1]}`;
      const target = byPath.get(targetPath);
      if (target) return target;
    }
  }

  const appMainFiles = files
    .filter((file) => /^webview\/assets\/app-main-.*\.js$/.test(file.path))
    .sort((a, b) => Number(b.node.size || 0) - Number(a.node.size || 0));
  if (appMainFiles[0]) return appMainFiles[0];

  throw new Error('Could not find webview/assets/app-main-*.js inside app.asar.');
}

function rtlInjection() {
  const css = [
    '[dir="auto"]{unicode-bidi:plaintext}',
    '[class*="_markdownContent_"],[class*="markdownContent"],[class*="markdownRoot"],[class*="markdown-surface"],[class*="prompt-text"],[class*="promptText"],[class*="user-formatted-text"],[class*="userFormattedText"]{unicode-bidi:plaintext!important}',
    '[class*="_markdownContent_"] :is(p,li,blockquote,h1,h2,h3,h4,h5,h6,td,th),[class*="markdownContent"] :is(p,li,blockquote,h1,h2,h3,h4,h5,h6,td,th),[class*="markdownRoot"] :is(p,li,blockquote,h1,h2,h3,h4,h5,h6,td,th),[class*="markdown-surface"] :is(p,li,blockquote,h1,h2,h3,h4,h5,h6,td,th){unicode-bidi:plaintext!important;text-align:start!important}',
    '[data-rtl-codex="rtl"]{direction:rtl!important;text-align:right!important;unicode-bidi:plaintext!important}',
    '[data-rtl-codex="ltr"]{direction:ltr!important;text-align:left!important;unicode-bidi:plaintext!important}',
    '[data-rtl-codex] :is(pre,code,kbd,samp,.monaco-editor,.cm-editor,.xterm,.view-line){direction:ltr!important;text-align:left!important;unicode-bidi:embed!important}',
    'pre,code,kbd,samp,.monaco-editor,.cm-editor,.xterm,.view-line{direction:ltr!important;text-align:left!important;unicode-bidi:embed!important}',
    'textarea,[contenteditable="true"],.ProseMirror{unicode-bidi:plaintext!important;text-align:start}',
  ].join('\n');

  const code = [
    MARKER,
    ';(()=>{',
    'const ID="rtl-codex-hebrew-fix";',
    'if(window.__rtlCodexHebrewFix)return;',
    'window.__rtlCodexHebrewFix=true;',
    'const RTL=/[\\u0590-\\u05FF\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF]/;',
    'const STRONG=/[A-Za-z\\u0590-\\u05FF\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF]/;',
    `const CSS=${JSON.stringify(css)};`,
    'function firstDir(text){const m=String(text||"").match(STRONG);return m&&RTL.test(m[0])?"rtl":"ltr"}',
    'function textOf(el){return typeof el.value==="string"?el.value:el.textContent||""}',
    'function skip(el){return !el||!el.closest?false:!!el.closest("pre,code,kbd,samp,.monaco-editor,.cm-editor,.xterm,.view-line,script,style")}',
    'function clear(el){if(!el.dataset||!el.dataset.rtlCodex)return;delete el.dataset.rtlCodex;el.style.removeProperty("direction");el.style.removeProperty("text-align");el.style.removeProperty("unicode-bidi")}',
    'function mark(el){if(!(el instanceof HTMLElement)||skip(el))return;const text=textOf(el);if(!text.trim()){clear(el);return}if(!RTL.test(text)){clear(el);return}const dir=firstDir(text);el.setAttribute("dir","auto");el.dataset.rtlCodex=dir;el.style.setProperty("direction",dir,"important");el.style.setProperty("text-align",dir==="rtl"?"right":"left","important");el.style.setProperty("unicode-bidi","plaintext","important")}',
    'function style(){if(document.getElementById(ID))return;const s=document.createElement("style");s.id=ID;s.textContent=CSS;(document.head||document.documentElement).appendChild(s)}',
    'const SELECTORS=["[class*=\\"_markdownContent_\\"]","[class*=\\"markdownContent\\"]","[class*=\\"markdownRoot\\"]","[class*=\\"markdown-surface\\"]","[class*=\\"prompt-text\\"]","[class*=\\"promptText\\"]","[class*=\\"user-formatted-text\\"]","[class*=\\"userFormattedText\\"]","[class*=\\"message\\"] p","[class*=\\"message\\"] li","p","li","blockquote","h1","h2","h3","h4","h5","h6","td","th","textarea","[contenteditable=\\"true\\"]",".ProseMirror"].join(",");',
    'function scan(){style();try{document.querySelectorAll(SELECTORS).forEach(mark)}catch{}}',
    'function schedule(){clearTimeout(window.__rtlCodexHebrewFixTimer);window.__rtlCodexHebrewFixTimer=setTimeout(scan,40)}',
    'function init(){scan();document.addEventListener("input",e=>{if(e.target)mark(e.target)},true);new MutationObserver(schedule).observe(document.body||document.documentElement,{subtree:true,childList:true,characterData:true});setInterval(scan,1500)}',
    'document.readyState==="loading"?document.addEventListener("DOMContentLoaded",init,{once:true}):setTimeout(init,0);',
    'window.rtlCodexRefresh=scan;',
    '})();',
  ].join('\n');
  return `\n\n${code}\n`;
}

function patchContent(content) {
  const text = content.toString('utf8');
  if (text.includes(MARKER)) return { changed: false, content };
  return {
    changed: true,
    content: Buffer.from(`${text}${rtlInjection()}`, 'utf8'),
  };
}

function rebuildArchive(asar, targetFile) {
  const files = getFiles(asar.header);
  const dataParts = [];
  let currentOffset = 0;
  let changed = false;

  for (const file of files) {
    if (file.node.offset == null) continue;
    let content = getPackedContent(asar, file);
    if (!content) throw new Error(`Could not read packed file: ${file.path}`);

    if (file.path === targetFile.path) {
      const patched = patchContent(content);
      changed = patched.changed;
      content = patched.content;
      if (changed || file.node.integrity) {
        file.node.integrity = integrityFor(content, file.node.integrity);
      }
    }

    file.node.offset = String(currentOffset);
    file.node.size = content.length;
    dataParts.push(content);
    currentOffset += content.length;
  }

  if (!changed) return { changed: false, archive: null };
  const headerBuffer = createHeaderBuffer(asar.header);
  return {
    changed: true,
    archive: Buffer.concat([headerBuffer, ...dataParts]),
  };
}

function statusFor(asar, targetFile) {
  const content = getPackedContent(asar, targetFile)?.toString('utf8') || '';
  return content.includes(MARKER);
}

function applyPatch(asarPath, asar, targetFile) {
  const result = rebuildArchive(asar, targetFile);
  if (!result.changed) {
    console.log('[OK] RTL fix is already injected.');
    return;
  }

  const backupPath = `${asarPath}.rtl-backup`;
  const tempPath = `${asarPath}.rtl-${process.pid}.tmp`;
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(asarPath, backupPath);
    console.log(`[BAK] Backup saved: ${backupPath}`);
  } else {
    console.log(`[BAK] Existing backup kept: ${backupPath}`);
  }

  try {
    fs.writeFileSync(tempPath, result.archive);
    fs.copyFileSync(tempPath, asarPath);
    fs.rmSync(tempPath, { force: true });
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
  console.log('[INJ] RTL fix injected into ChatGPT/Codex app.asar.');
}

function restoreBackup(asarPath) {
  const backupPath = `${asarPath}.rtl-backup`;
  if (!fs.existsSync(backupPath)) {
    console.log(`[SKIP] No backup found: ${backupPath}`);
    return;
  }
  fs.copyFileSync(backupPath, asarPath);
  console.log('[RESTORE] app.asar restored from backup.');
}

function main() {
  const { asarPath, mode } = parseArgs(process.argv.slice(2));
  const resolvedAsar = locateAsar(asarPath);

  console.log(`ChatGPT/Codex app.asar: ${resolvedAsar}`);
  if (mode === '--restore') {
    restoreBackup(resolvedAsar);
    return;
  }

  const asar = readAsar(resolvedAsar);
  const files = getFiles(asar.header);
  const targetFile = findTargetFile(asar, files);
  const injected = statusFor(asar, targetFile);

  console.log(`Target bundle: ${targetFile.path}`);
  console.log(`Status: ${injected ? 'injected' : 'not injected'}`);

  if (mode === '--status') return;

  if (mode === '--dry-run') {
    console.log(injected ? '[DRY] No change needed.' : '[DRY] Would inject RTL fix and create app.asar.rtl-backup.');
    return;
  }

  if (mode === '--apply') {
    applyPatch(resolvedAsar, asar, targetFile);
    console.log('Restart ChatGPT/Codex after applying the fix.');
    return;
  }

  throw new Error(`Unknown mode: ${mode}`);
}

try {
  main();
} catch (error) {
  console.error(`[ERR] ${error instanceof Error ? error.message : String(error)}`);
  console.error('If ChatGPT/Codex is running or installed under WindowsApps, close it first and run PowerShell as Administrator.');
  process.exit(1);
}
