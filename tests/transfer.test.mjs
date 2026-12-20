import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8')
  .split("$('#open-add').addEventListener")[0];

function createContext(fetch = async () => { throw new Error('Unexpected network request'); }) {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      content: '', textContent: '', hidden: true,
      classList: { add() {}, remove() {} },
      querySelector: () => element('status'),
      showModal() {}, close() {}
    });
    return elements.get(selector);
  };
  const context = vm.createContext({
    window: {}, document: { querySelector: element },
    localStorage: { getItem: () => null }, fetch, console
  });
  vm.runInContext(source + "\nconst sheetExportDialog=$('#sheet-export-dialog');", context);
  return { context, element, run: code => vm.runInContext(code, context) };
}

test('ChatGPTの1列の回答を確認候補に渡す', () => {
  const { run } = createContext();
  run("openImport=()=>{}; openReview=(people, dates, options)=>{window.review={people, options}}");
  run("importChatgptText('名前\\n山田 花子\\n佐藤 太郎')");
  assert.equal(run('window.review.people.length'), 2);
  assert.equal(run('window.review.people[0].name'), '山田 花子');
  assert.equal(run('window.review.options.source'), 'chatgpt');
});

test('複数列や空の回答を拒否する', () => {
  const { run } = createContext();
  assert.throws(() => run("importChatgptText('名前,コメント\\n山田,hello')"));
  assert.throws(() => run("importChatgptText('名前')"));
});

test('Google Sheetsは新規作成後にRAWで書き込む', async () => {
  const calls = [];
  const { run, element } = createContext(async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ spreadsheetId: 'test-sheet' }) };
  });
  await run("writeGoogleSheet('test-token', [['名前'], ['=1+1']])");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[1].options.method, 'PUT');
  assert.match(calls[1].url, /valueInputOption=RAW/);
  assert.equal(JSON.parse(calls[1].options.body).values[1][0], '=1+1');
  assert.match(element('#google-sheet-result').href, /test-sheet/);
});

test('表の作成に失敗した場合は書き込みを行わない', async () => {
  let calls = 0;
  const { run } = createContext(async () => { calls++; return { ok: false }; });
  await assert.rejects(run("writeGoogleSheet('test-token', [['名前']])"));
  assert.equal(calls, 1);
});

test('書き込みに失敗しても作成済みの表へのリンクを残す', async () => {
  let calls = 0;
  const { run, element } = createContext(async () => ++calls === 1
    ? { ok: true, json: async () => ({ spreadsheetId: 'test-sheet' }) }
    : { ok: false });
  await assert.rejects(run("writeGoogleSheet('test-token', [['名前']])"), /書き込みに失敗/);
  assert.match(element('#google-sheet-result').href, /test-sheet/);
});

test('認証設定がない場合は送信しない', async () => {
  let calls = 0;
  const { run } = createContext(async () => { calls++; });
  await run('prepareGoogle()');
  run('authorizeGoogleSheet()');
  assert.equal(calls, 0);
  assert.equal(run("validGoogleClientId('123-abc.apps.googleusercontent.com')"), true);
  assert.equal(run("validGoogleClientId('secret')"), false);
});
