(() => {
'use strict';
const STORAGE_KEY = 'enishi.contacts.v1';
const allowCloudOcr = window.ENISHI_CONFIG?.allowCloudOcr !== false;
const contacts = loadContacts();
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const nameCollator = new Intl.Collator('ja', { usage: 'sort', sensitivity: 'base' });
const personDialog = $('#person-dialog');
const importDialog = $('#import-dialog');
let toastTimer;
let ocrWorker;
let pendingPeople = [];
let pendingDates = [];
const selectedIds = new Set();

function loadContacts() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(value) ? value.filter(isPerson) : [];
  } catch { return []; }
}
function isPerson(value) { return value && typeof value.name === 'string' && typeof value.id === 'string'; }
function priorityValue(value) { const n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 3; }
function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0,10) === value;
}
function localDateValue(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(contacts)); render(); return true; }
  catch { showToast('保存できませんでした。端末の空き容量をご確認ください。'); return false; }
}
function id() { return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
function normalized(value) { return String(value || '').normalize('NFKC').toLocaleLowerCase('ja').replace(/[\s\u3000・･.,，、。]/g, ''); }
function showToast(message) {
  const toast = $('#toast'); toast.textContent = message; toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
function configureDeployment() {
  const guideImportPrivacy = $('#guide-import-privacy');
  if (guideImportPrivacy) guideImportPrivacy.textContent = allowCloudOcr
    ? '高精度AIを選ぶと選択画像をOpenAI APIへ送信します。オフなら端末内で処理します。'
    : '公開版では写真・動画を端末内で処理します。画像は外部へ送信しません。';
  if (allowCloudOcr) return;
  $('#cloud-ocr').checked = false;
  $('.cloud-ocr-choice').hidden = true;
  $('.privacy-note').hidden = true;
  $('#import-intro').textContent = '写真・動画はこの端末内で読み取ります。APIキーは不要で、画像はOpenAIへ送信されません。';
  $('#privacy-summary').textContent = '連絡先とアプリ内の写真・動画の読み取りはこのブラウザ内で処理します。ChatGPTに自分で添付した内容はChatGPTへ送信されます。Google Sheetsへの出力を実行すると連絡先がGoogleに送信されます。';
}
function matchesCurrentFilters(person) {
  const query=normalized($('#search').value);
  const priority=$('#priority-filter').value;
  const text=normalized(`${person.name}${person.company}${person.note}${person.priority}${person.lastContactDate}${person.nextAppointmentDate}`);
  return (!query||text.includes(query))&&(priority==='all'||priorityValue(person.priority)===Number(priority));
}
function render() {
  $('#contact-count').textContent = contacts.length.toLocaleString('ja-JP');
  const query = normalized($('#search').value);
  const ordered = [...contacts];
  const [sortBy, direction] = $('#sort-order').value.split('-');
  if (sortBy === 'kana') {
    ordered.sort((a,b) => nameCollator.compare(a.name, b.name));
    if (direction === 'desc') ordered.reverse();
  } else if (sortBy === 'added') {
    if (direction === 'desc') ordered.reverse();
  } else if (sortBy === 'last') {
    ordered.sort((a,b)=>{
      const da=isIsoDate(a.lastContactDate)?a.lastContactDate:'';
      const db=isIsoDate(b.lastContactDate)?b.lastContactDate:'';
      if(!da&&!db)return 0;
      if(!da)return 1;
      if(!db)return -1;
      return direction==='desc'?db.localeCompare(da):da.localeCompare(db);
    });
  } else if (sortBy === 'priority') {
    ordered.sort((a,b)=>direction==='desc'?priorityValue(b.priority)-priorityValue(a.priority):priorityValue(a.priority)-priorityValue(b.priority));
  }
  const visible = ordered.filter(matchesCurrentFilters);
  const list = $('#contact-list'); list.replaceChildren();
  for (const person of visible) {
    const card = document.createElement('article'); card.className = 'contact-card';
    const select = document.createElement('input'); select.type='checkbox'; select.className='contact-select'; select.checked=selectedIds.has(person.id); select.setAttribute('aria-label',`${person.name}を選択`);
    select.addEventListener('change',()=>{ if(select.checked) selectedIds.add(person.id); else selectedIds.delete(person.id); updateBulkControls(visible); });
    const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.textContent = [...person.name][0] || '縁';
    const detail = document.createElement('div'); detail.className = 'contact-main';
    const name = document.createElement('strong'); name.textContent = person.name;
    detail.append(name);
    const details=[person.company,person.note].filter(Boolean);
    const sub = document.createElement('small'); sub.textContent = details.join(' · ') || 'メモはありません';
    detail.append(sub);
    const controls=document.createElement('div');controls.className='contact-controls';
    const priorityGroup=document.createElement('div');priorityGroup.className='priority-choices';priorityGroup.setAttribute('role','group');priorityGroup.setAttribute('aria-label',`${person.name}の優先度`);
    const priorityCaption=document.createElement('span');priorityCaption.className='control-caption';priorityCaption.textContent='優先度';priorityGroup.append(priorityCaption);
    for(let value=1;value<=5;value++){
      const choice=document.createElement('button');choice.type='button';choice.className='priority-choice';choice.textContent=String(value);choice.setAttribute('aria-label',`${person.name}の優先度を${value}に設定`);choice.setAttribute('aria-pressed',String(priorityValue(person.priority)===value));
      if(priorityValue(person.priority)===value)choice.classList.add('selected');
      choice.addEventListener('click',()=>setPriority(person,value,priorityGroup));priorityGroup.append(choice);
    }
    const dateFields=document.createElement('div');dateFields.className='inline-date-fields';
    for(const [key,labelText] of [['lastContactDate','最終連絡日'],['nextAppointmentDate','次のアポ日']]){
      const dateLabel=document.createElement('label');dateLabel.className='inline-date-field';
      const caption=document.createElement('span');caption.textContent=labelText;
      const dateInput=document.createElement('input');dateInput.type='date';dateInput.value=isIsoDate(person[key])?person[key]:'';dateInput.setAttribute('aria-label',`${person.name}の${labelText}`);
      dateInput.addEventListener('change',()=>updateContactDate(person,key,dateInput.value));
      dateLabel.append(caption,dateInput);dateFields.append(dateLabel);
    }
    controls.append(priorityGroup,dateFields);
    const actions = document.createElement('div'); actions.className = 'contact-buttons';
    const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = '✎'; edit.setAttribute('aria-label', `${person.name}を編集`); edit.addEventListener('click', () => openPerson(person));
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `${person.name}を削除`); remove.addEventListener('click', () => removePerson(person.id));
    actions.append(edit, remove); card.append(select, avatar, detail, actions, controls); list.append(card);
  }
  $('#bulk-toolbar').hidden = !contacts.length;
  updateBulkControls(visible);
  $('#empty-state').hidden = contacts.length > 0;
  $('#no-results').hidden = contacts.length===0 || visible.length>0;
}
function setPriority(person,value,group){
  const previous=person.priority;person.priority=value;
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify(contacts));}
  catch{person.priority=previous;showToast('優先度を保存できませんでした。端末の空き容量をご確認ください。');}
  if(sortSelect.value.startsWith('priority-')||($('#priority-filter').value!=='all'&&Number($('#priority-filter').value)!==priorityValue(person.priority))){render();return;}
  const selected=priorityValue(person.priority);
  group.querySelectorAll('.priority-choice').forEach(button=>{
    const active=Number(button.textContent)===selected;button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));
  });
}
function updateContactDate(person,key,value){
  if(!['lastContactDate','nextAppointmentDate'].includes(key))return;
  const previous=person[key]||'';person[key]=value===''?'':isIsoDate(value)?value:previous;
  if(!persist()){person[key]=previous;render();}
}
function updateBulkControls(visible) {
  for (const person of [...selectedIds]) if (!contacts.some(contact=>contact.id===person)) selectedIds.delete(person);
  const visibleSelected=visible.filter(person=>selectedIds.has(person.id)).length;
  const selectAll=$('#select-visible');
  selectAll.checked=visible.length>0&&visibleSelected===visible.length;
  selectAll.indeterminate=visibleSelected>0&&visibleSelected<visible.length;
  $('#selected-count').textContent=`${selectedIds.size}人選択中`;
  $('#bulk-delete').disabled=selectedIds.size===0;
}
function openPerson(person = null) {
  $('#person-title').textContent = person ? '連絡先を編集' : '連絡先を登録';
  $('#person-id').value = person?.id || '';
  $('#person-name').value = person?.name || '';
  $('#person-company').value = person?.company || '';
  $('#person-note').value = person?.note || '';
  $('#person-priority').value = String(priorityValue(person?.priority));
  $('#person-last-contact').value = isIsoDate(person?.lastContactDate) ? person.lastContactDate : '';
  $('#person-next-appointment').value = isIsoDate(person?.nextAppointmentDate) ? person.nextAppointmentDate : '';
  personDialog.showModal();
  setTimeout(() => $('#person-name').focus(), 50);
}
function removePerson(personId) {
  const index = contacts.findIndex(person => person.id === personId);
  if (index < 0 || !confirm(`「${contacts[index].name}」を削除しますか？`)) return;
  contacts.splice(index, 1); selectedIds.delete(personId); persist(); showToast('連絡先を削除しました。');
}
function removeSelected() {
  const count=selectedIds.size;
  if (!count || !confirm(`選択した${count}人を削除します。この操作は元に戻せません。よろしいですか？`)) return;
  for (let i=contacts.length-1;i>=0;i--) if (selectedIds.has(contacts[i].id)) contacts.splice(i,1);
  selectedIds.clear(); persist(); showToast(`${count}人を削除しました。`);
}
function openImport() {
  importDialog.classList.remove('text-review-mode');
  $('#import-title').textContent='写真・動画から追加';
  $('#media-files').value = ''; $('#import-progress').hidden = true; $('#review-area').hidden = true;
  $('#review-list').replaceChildren(); pendingPeople = []; pendingDates = [];
  importDialog.showModal();
}
function escapeCsv(value) { const text=String(value ?? '');return `"${(/^[=+\-@\t\r]/.test(text)?"'":"")}${text.replaceAll('"', '""')}"`; }
function exportRows() {
  return [['名前','会社・所属','メモ','優先度','最終連絡日','次のアポ日','登録日'], ...contacts.map(p => [p.name,p.company,p.note,priorityValue(p.priority),isIsoDate(p.lastContactDate)?p.lastContactDate:'',isIsoDate(p.nextAppointmentDate)?p.nextAppointmentDate:'',new Date(p.createdAt || Date.now()).toLocaleDateString('ja-JP')])];
}
function exportCsv() {
  if (!contacts.length) { showToast('書き出す連絡先がありません。'); return; }
  const rows = exportRows();
  const csv = '\ufeff' + rows.map(row => row.map(escapeCsv).join(',')).join('\r\n');
  download(new Blob([csv], {type:'text/csv;charset=utf-8'}), `ENISHI_contacts_${dateStamp()}.csv`);
  showToast('CSVを書き出しました。');
}
function sheetCell(value) {
  const text=String(value ?? '').replace(/[\t\r\n]+/g,' ');
  return /^\s*[=+\-@]/.test(text) ? "'" + text : text;
}
function copyUsingSelection(value, dialog) {
  const previous=document.activeElement;
  const field=document.createElement('textarea');
  field.value=value;field.readOnly=true;
  field.style.cssText='position:fixed;left:0;top:0;opacity:0;pointer-events:none';
  dialog.append(field);
  let copied=false;
  try{
    field.focus();field.select();field.setSelectionRange(0,field.value.length);
    copied=typeof document.execCommand==='function' && document.execCommand('copy');
  }catch{}
  finally{field.remove();if(previous instanceof HTMLElement)previous.focus({preventScroll:true});}
  return copied;
}
async function copyTransferText(value, dialog, status=dialog.querySelector('.transfer-status'), successMessage='コピーしました。') {
  // Selection copying works in browsers that restrict clipboard access on local files.
  if(copyUsingSelection(value,dialog)){
    status.textContent=successMessage;
    dialog.querySelector('.transfer-fallback')?.remove();
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    status.textContent=successMessage;
    dialog.querySelector('.transfer-fallback')?.remove();
  } catch {
    status.textContent='文字を選択しました。⌘＋C または Ctrl＋C でコピーしてください。';
    const prompt=dialog.querySelector('#chatgpt-prompt');
    if(prompt && prompt.value===value){prompt.focus();prompt.select();return;}
    let field=dialog.querySelector('.transfer-fallback');
    if(!field){
      const label=document.createElement('label');
      label.className='transfer-label transfer-fallback';
      label.textContent='コピーできない場合は、下の文字を選択してコピーしてください。';
      field=document.createElement('textarea');
      field.className='transfer-text';field.readOnly=true;field.rows=5;
      label.append(field);status.before(label);
    } else {
      field=field.querySelector('textarea');
    }
    field.value=value;field.focus();field.select();
  }
}
function parseChatgptNames(value) {
  const lines=String(value || '').replace(/^\uFEFF/,'').split(/\r\n|\n|\r/);
  const names=[];
  let nameColumn=-1, table=false;
  for(let line of lines){
    line=line.trim();
    if(!line || /^\x60\x60\x60[^\x60]*$/.test(line))continue;
    // ChatGPT may copy Markdown hard breaks as a backslash at the end of each line.
    line=line.replace(/[\\＼]+\s*$/u,'').trim()
      .replace(/^(?:[-*•]\s+|\d+[.)]\s+)/,'');
    if(!line)continue;
    const isNameHeader=cell=>['名前','氏名','name'].includes(cell.trim().toLowerCase());
    if(!names.length && nameColumn<0 && line.includes('|')){
      const cells=line.replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim());
      const index=cells.findIndex(isNameHeader);
      if(index>=0){nameColumn=index;table=true;continue;}
    }
    if(table){
      const cells=line.replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim());
      if(cells.every(cell=>/^:?-+:?$/.test(cell)))continue;
      line=cells[nameColumn]||'';
    }else if(nameColumn>=0){
      let cells;
      try{cells=parseCsv(line)[0];}catch{cells=null;}
      line=cells?.[nameColumn]||'';
    }else if(!names.length && line.includes(',')){
      let cells;
      try{cells=parseCsv(line)[0];}catch{cells=null;}
      const index=cells?.findIndex(isNameHeader)??-1;
      if(index>=0 && cells.length>1){nameColumn=index;continue;}
    }
    // Plain text names can contain commas. Decode quotes only for a single CSV field.
    if(line.startsWith('"') && line.endsWith('"')){
      try{const cells=parseCsv(line);if(cells.length===1 && cells[0].length===1)line=cells[0][0];}catch{}
    }
    const name=line.trim().replace(/[\\＼]+\s*$/u,'').trim();
    if(name)names.push(name);
  }
  if(names.length && ['名前','氏名','name'].includes(names[0].toLowerCase()))names.shift();
  if(!names.length || names.length>5000 || names.some(name=>name.length>80))throw new Error('名前の一覧を確認してください。');
  return names;
}
function importChatgptText(value) {
  const names=parseChatgptNames(value);
  openImport();
  importDialog.classList.add('text-review-mode');
  $('#import-title').textContent='ChatGPTの名前を確認';
  openReview(names.map(name=>({name,confidence:100})),[],{source:'chatgpt'});
  importDialog.scrollTop=0;
}
async function receiveChatgptResult() {
  const dialog=$('#chatgpt-csv-dialog'), status=dialog.querySelector('.transfer-status');
  let value=$('#chatgpt-result').value.trim();
  if(!value){
    try{value=await navigator.clipboard.readText();}
    catch{
      dialog.querySelector('details').open=true;
      $('#chatgpt-result').focus();
      status.textContent='回答を下の欄に貼り付けてから、もう一度取り込みを押してください。';
      return;
    }
  }
  try{
    if(!value.trim())throw new Error('ChatGPTの回答をコピーしてください。');
    // Check the pasted text before switching to the review dialog.
    parseChatgptNames(value);
    dialog.close();importChatgptText(value);
    $('#chatgpt-result').value='';
  }catch(error){
    if(importDialog.open)importDialog.close();
    if(!dialog.open)dialog.showModal();
    dialog.querySelector('details').open=true;
    status.textContent=error.message||'名前の一覧を確認してください。';
  }
}

const GOOGLE_SCOPE='https://www.googleapis.com/auth/drive.file';
const GOOGLE_ID_KEY='enishi.google.clientId.v1';
let googleLibraryPromise;
function googleClientId(){
  const configured=$('meta[name="google-oauth-client-id"]').content.trim();
  try{return localStorage.getItem(GOOGLE_ID_KEY) || configured;}catch{return configured;}
}
function validGoogleClientId(value){return /^\d+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.test(value);}
function loadGoogleIdentity(){
  if(window.google?.accounts?.oauth2)return Promise.resolve();
  if(!googleLibraryPromise)googleLibraryPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://accounts.google.com/gsi/client';script.async=true;
    script.onload=()=>window.google?.accounts?.oauth2?resolve():reject(new Error('Google認証を読み込めませんでした。'));
    script.onerror=()=>reject(new Error('Google認証を読み込めませんでした。通信を確認してください。'));
    document.head.append(script);
  }).catch(error=>{googleLibraryPromise=undefined;throw error;});
  return googleLibraryPromise;
}
async function writeGoogleSheet(token, rows){
  const status=$('#google-export-status');
  const result=$('#google-sheet-result');
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const created=await fetch('https://sheets.googleapis.com/v4/spreadsheets',{
    method:'POST',headers,body:JSON.stringify({
      properties:{title:'ENISHI '+dateStamp()},sheets:[{properties:{title:'ENISHI',gridProperties:{rowCount:Math.max(1000,rows.length),columnCount:7}}}]
    })
  });
  if(!created.ok)throw new Error('Googleの表を作成できませんでした。API設定と権限を確認してください。');
  const sheet=await created.json();
  if(!sheet.spreadsheetId)throw new Error('作成した表を確認できませんでした。');
  result.href='https://docs.google.com/spreadsheets/d/'+encodeURIComponent(sheet.spreadsheetId)+'/edit';
  result.hidden=false;
  const range=encodeURIComponent("'ENISHI'!A1");
  const written=await fetch('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(sheet.spreadsheetId)+'/values/'+range+'?valueInputOption=RAW',{
    method:'PUT',headers,body:JSON.stringify({range:"'ENISHI'!A1",majorDimension:'ROWS',values:rows.map(row=>row.map(value=>value??''))})
  });
  if(!written.ok)throw new Error('表は作成されましたが、書き込みに失敗しました。作成した表を確認してください。');
  status.textContent='Google スプレッドシートに書き込みました。';
}
async function prepareGoogle(){
  const status=$('#google-export-status');
  if(!contacts.length){status.textContent='書き出す連絡先がありません。';return;}
  if(!validGoogleClientId(googleClientId())){
    $('#google-setup').open=true;status.textContent='管理者がGoogleのOAuthクライアントIDを設定してください。';return;
  }
  status.textContent='Google認証を準備しています。';
  try{
    await loadGoogleIdentity();
    $('#write-google-sheet').hidden=false;
    $('#prepare-google').hidden=true;
    status.textContent='準備できました。認証ボタンからGoogleに接続してください。';
  }catch(error){status.textContent=error.message;}
}
function authorizeGoogleSheet(){
  const status=$('#google-export-status');
  if(!contacts.length || !validGoogleClientId(googleClientId()) || !window.google?.accounts?.oauth2){
    status.textContent='Google連携をもう一度準備してください。';return;
  }
  const rows=exportRows();
  const button=$('#write-google-sheet');button.disabled=true;
  $('#google-sheet-result').hidden=true;
  const reset=()=>{button.disabled=false;};
  try{
    const oauth=window.google.accounts.oauth2;
    const client=oauth.initTokenClient({
      client_id:googleClientId(),scope:GOOGLE_SCOPE,include_granted_scopes:false,
      callback:async response=>{
        try{
          if(!sheetExportDialog.open)return;
          if(response.error || !response.access_token || !oauth.hasGrantedAllScopes(response,GOOGLE_SCOPE)){
            status.textContent='Googleの認証が完了しませんでした。';return;
          }
          status.textContent='Googleの表に書き込んでいます。';
          await writeGoogleSheet(response.access_token,rows);
        }catch(error){status.textContent=error.message||'Googleへの書き込みに失敗しました。';}
        finally{reset();}
      },
      error_callback:()=>{status.textContent='Googleの認証画面を開けませんでした。ポップアップ設定を確認してください。';reset();}
    });
    client.requestAccessToken();
  }catch{status.textContent='Google認証を開始できませんでした。';reset();}
}
function dateStamp() { return new Date().toISOString().slice(0,10); }
function download(blob, filename) {
  const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function backup() {
  const data = { app: 'ENISHI', version: 1, exportedAt: new Date().toISOString(), contacts };
  download(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}), `ENISHI_backup_${dateStamp()}.json`);
  showToast('バックアップを保存しました。');
}
function restore(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const incoming = Array.isArray(parsed) ? parsed : parsed.contacts;
      if (!Array.isArray(incoming) || incoming.some(p => typeof p?.name !== 'string' || !p.name.trim())) throw new Error('invalid');
      let added = 0;
      for (const raw of incoming) {
        const person = {id: id(), name: raw.name.trim().slice(0,80), company: String(raw.company || '').slice(0,100), note: String(raw.note || '').slice(0,1000), priority: priorityValue(raw.priority), lastContactDate: isIsoDate(raw.lastContactDate)?raw.lastContactDate:'', nextAppointmentDate:isIsoDate(raw.nextAppointmentDate)?raw.nextAppointmentDate:'', createdAt: raw.createdAt || new Date().toISOString()};
        const match = contacts.find(p => normalized(p.name) === normalized(person.name));
        if (match) {
          match.company ||= person.company; match.note ||= person.note; match.priority ||= person.priority; match.lastContactDate ||= person.lastContactDate; match.nextAppointmentDate ||= person.nextAppointmentDate;
        } else { contacts.push(person); added++; }
      }
      persist(); showToast(`${added}人を復元しました。重複はまとめました。`);
    } catch { showToast('このバックアップファイルを読み込めませんでした。'); }
  };
  reader.readAsText(file);
}
function parseCsv(text) {
  const rows=[];let row=[];let cell='';let quoted=false;
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(quoted){
      if(char==='"'&&text[i+1]==='"'){cell+='"';i++;}
      else if(char==='"')quoted=false;
      else cell+=char;
    }else if(char==='"'&&cell==='')quoted=true;
    else if(char===','){row.push(cell);cell='';}
    else if(char==='\n'){row.push(cell);if(row.some(value=>value.trim()))rows.push(row);row=[];cell='';}
    else if(char!=='\r')cell+=char;
  }
  if(quoted)throw new Error('CSVの引用符が閉じていません。');
  row.push(cell);if(row.some(value=>value.trim()))rows.push(row);
  return rows;
}
function importCsv(file) {
  if(file.size>2*1024*1024){showToast('CSVは2MB以下のファイルを選んでください。');return;}
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const rows=parseCsv(String(reader.result||'').replace(/^\uFEFF/,''));
      if(!rows.length)throw new Error('CSVに名前がありません。');
      const aliases={name:['名前','氏名','name'],company:['会社・所属','会社','所属','company'],note:['メモ','コメント','note'],priority:['優先度','priority'],lastContactDate:['最終連絡日','lastcontactdate'],nextAppointmentDate:['次のアポ日','nextappointmentdate'],createdAt:['登録日','createdat']};
      const clean=value=>String(value||'').trim().normalize('NFKC').toLocaleLowerCase('ja').replace(/[\s　・･._-]/g,'');
      const first=rows[0].map(clean);const headers={};
      for(const [key,names] of Object.entries(aliases)){const index=first.findIndex(cell=>names.some(name=>clean(name)===cell));if(index>=0)headers[key]=index;}
      const hasHeader=Number.isInteger(headers.name);const dataRows=hasHeader?rows.slice(1):rows;
      const candidates=dataRows.map(cells=>{
        const get=key=>hasHeader&&Number.isInteger(headers[key])?String(cells[headers[key]]||'').trim():'';
        return {name:String(cells[hasHeader?headers.name:0]||'').trim(),company:get('company'),note:get('note'),priority:get('priority'),lastContactDate:get('lastContactDate'),nextAppointmentDate:get('nextAppointmentDate')};
      }).filter(person=>person.name).slice(0,5000);
      if(!candidates.length)throw new Error('取り込める名前がありません。');
      const unique=new Map();for(const person of candidates){const key=normalized(person.name);if(key&&!unique.has(key))unique.set(key,person);}
      const incoming=[...unique.values()];
      if(!confirm(`${incoming.length}人の名前をCSVから取り込みます。既存の連絡先と同じ名前はまとめます。続けますか？`))return;
      const before=contacts.map(person=>({...person}));let added=0;let merged=0;
      for(const raw of incoming){
        const person={id:id(),name:raw.name.slice(0,80),company:raw.company.slice(0,100),note:raw.note.slice(0,1000),priority:priorityValue(raw.priority),lastContactDate:isIsoDate(raw.lastContactDate)?raw.lastContactDate:'',nextAppointmentDate:isIsoDate(raw.nextAppointmentDate)?raw.nextAppointmentDate:'',createdAt:new Date().toISOString()};
        const match=contacts.find(existing=>normalized(existing.name)===normalized(person.name));
        if(match){match.company||=person.company;match.note||=person.note;match.lastContactDate||=person.lastContactDate;match.nextAppointmentDate||=person.nextAppointmentDate;merged++;}
        else{contacts.push(person);added++;}
      }
      if(persist())showToast(`${added}人を追加しました${merged?`、既存の${merged}人と名寄せしました`:''}${candidates.length>incoming.length?`（CSV内の重複${candidates.length-incoming.length}件を除外）`:''}。`);
      else contacts.splice(0,contacts.length,...before);
    }catch(error){showToast(error.message||'CSVを読み込めませんでした。');}
  };
  reader.onerror=()=>showToast('CSVファイルを読み込めませんでした。');
  reader.readAsText(file,'UTF-8');
}
function openReview(candidates, dates=[], {processedFiles=0, failedFiles=0, source='ocr'}={}) {
  const fromChatgpt=source==='chatgpt';
  $('#review-hint').textContent=fromChatgpt
    ? 'ChatGPTの回答を確認してください。不要な名前はチェックを外せます。'
    : '友だち一覧の名前行を優先し、コメント・広告・画面メニューらしい行を省きます。候補は保存前に確認してください。';
  $('#select-all-import').hidden=!fromChatgpt;
  const unique = new Map();
  const uiLabels = new Set(['友だち','友達','タイムライン','メッセージ','プロフィール','写真','動画','投稿','シェア','いいね','コメント','検索','キャンセル','設定','ホーム','トーク','グループ','お気に入り','公式アカウント','ショップ','ニュース','アプリ','閉じる','新しいアカウント','予定','作成','画面','メニュー','利用']);
  for (const person of candidates) {
    const name = fromChatgpt ? person.name.trim() : person.name.trim().normalize('NFKC')
      .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')
      .replace(/(?<=[ぁ-んァ-ヶ一-龠])\s+(?=[ぁ-んァ-ヶ一-龠])/gu, '')
      .replace(/\s{2,}/g,' ');
    const key = normalized(name);
    const chars = [...name];
    if (!name || chars.length > (fromChatgpt ? 80 : 40) || !/[\p{L}\p{N}]/u.test(name) || uiLabels.has(name) || person.confidence < 30) continue;
    if (!unique.has(key)) unique.set(key, {name, confidence: person.confidence || 0});
  }
  const maxReviewCandidates = fromChatgpt ? 5000 : 1000;
  const allCandidates = [...unique.values()].sort((a,b) => b.confidence - a.confidence);
  pendingPeople = allCandidates.slice(0,maxReviewCandidates);
  pendingDates = [...new Set(dates.filter(isIsoDate))].sort((a,b)=>b.localeCompare(a));
  const dateReview=$('#date-review'),dateSelect=$('#detected-date');
  dateSelect.replaceChildren(new Option('日付を選択してください',''));
  for (const date of pendingDates) dateSelect.add(new Option(date,date));
  dateReview.hidden = pendingDates.length===0;
  $('#review-count').textContent = `${pendingPeople.length}${allCandidates.length > maxReviewCandidates ? '+' : ''}件`;
  const host = $('#review-list'); host.replaceChildren();
  const summary = document.createElement('p'); summary.className='review-hint';
  const parts = [];
  if (processedFiles) parts.push(`${processedFiles}件の画像・動画を処理`);
  if (failedFiles) parts.push(`${failedFiles}件は読み取り失敗`);
  if (allCandidates.length > maxReviewCandidates) parts.push(`候補が多いため上位${maxReviewCandidates}件を表示`);
  if (parts.length) { summary.textContent=parts.join('。')+'。'; host.append(summary); }
  if (!pendingPeople.length) {
    const message = document.createElement('p'); message.className='review-hint'; message.textContent='名前を読み取れませんでした。別の画面を選ぶか、連絡先を手入力してください。'; host.append(message);
  }
  pendingPeople.forEach((person, index) => {
    const row = document.createElement('label'); row.className = 'review-row';
    const input = document.createElement('input'); input.value = person.name; input.maxLength = 80; input.dataset.index = index; input.setAttribute('aria-label','名前を確認・修正');
    const duplicate = contacts.some(old => normalized(old.name) === normalized(person.name));
    const checkLabel = document.createElement('span'); checkLabel.className='review-check';
    const check = document.createElement('input'); check.type='checkbox'; check.checked = fromChatgpt; check.dataset.selectIndex=index;
    const checkText = document.createElement('small'); checkText.textContent = duplicate ? (pendingDates.length?'登録済み・日付更新':'登録済み・名寄せ') : fromChatgpt ? '名前を確認' : person.confidence >= 88 ? '高信頼候補・要確認' : '要確認'; checkLabel.append(check,checkText);
    row.append(input,checkLabel); host.append(row);
  });
  $('#save-imported').disabled = !pendingPeople.length;
  $('#review-area').hidden = false;
}
function saveImported() {
  let added=0, merged=0, dated=0;
  const selectedDate=isIsoDate($('#detected-date').value)?$('#detected-date').value:'';
  $$('#review-list .review-row').forEach(row => {
    const input = $('input:not([type=checkbox])', row), checkbox = $('input[type=checkbox]', row);
    const name = input.value.trim(); if (!checkbox.checked || !name) return;
    const match = contacts.find(p => normalized(p.name) === normalized(name));
    if (match) {
      merged++;
      if (selectedDate && match.lastContactDate!==selectedDate) { match.lastContactDate=selectedDate; dated++; }
      return;
    }
    contacts.push({id:id(), name:name.slice(0,80), company:'', note:'', priority:3, lastContactDate:selectedDate, nextAppointmentDate:'', createdAt:new Date().toISOString()}); added++;
    if (selectedDate) dated++;
  });
  if (added || dated) persist();
  importDialog.close(); showToast(`${added}人を登録しました${merged ? `、${merged}件を名寄せしました` : ''}${dated ? `、最終連絡日を${dated}人に記録しました` : ''}。`);
}
function inferCandidateLines(lines, confidence=0) {
  const rows = Array.isArray(lines) ? lines.map(line => ({
    name:line.text || '', confidence:Number(line.confidence ?? confidence), bbox:line.bbox || null
  })) : [];
  return rows.map(line => ({...line,name:line.name.trim().normalize('NFKC')
    .replace(/(?<=[ぁ-んァ-ヶ一-龠])\s+(?=[ぁ-んァ-ヶ一-龠])/gu, '')
    .replace(/\s{2,}/g,' ')}))
    .filter(line => [...line.name].length >= 1 && [...line.name].length <= 40 && /[\p{L}\p{N}]/u.test(line.name));
}
function median(values) {
  if (!values.length) return 0;
  const sorted=[...values].sort((a,b)=>a-b), middle=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
}
function lineInkStrength(imageData, bbox) {
  if (!bbox || !imageData) return 0;
  const {data,width,height}=imageData;
  const x0=Math.max(0,Math.floor(bbox.x0)),y0=Math.max(0,Math.floor(bbox.y0));
  const x1=Math.min(width,Math.ceil(bbox.x1)),y1=Math.min(height,Math.ceil(bbox.y1));
  if (x1<=x0 || y1<=y0) return 0;
  const luma=(x,y)=>{const i=(y*width+x)*4;return .2126*data[i]+.7152*data[i+1]+.0722*data[i+2];};
  const border=[];
  for(let x=x0;x<x1;x+=2){if(y0>0)border.push(luma(x,y0-1));if(y1<height)border.push(luma(x,y1));}
  for(let y=y0;y<y1;y+=2){if(x0>0)border.push(luma(x0-1,y));if(x1<width)border.push(luma(x1,y));}
  const background=median(border);
  if (!border.length) return 0;
  let sum=0,count=0;
  for(let y=y0;y<y1;y+=1)for(let x=x0;x<x1;x+=1){sum+=Math.max(0,Math.abs(luma(x,y)-background)-18);count++;}
  return count?sum/count:0;
}
function lineLooksLikeUi(name) {
  const compact=name.normalize('NFKC').replace(/[\s　]/g,'').toLowerCase();
  return /(友だち|友達|お気に入り|グループ|公式アカウント|オープンチャット|タイムライン|トーク|ホーム|ショップ|ショッピング|ニュース|広告|スポンサー|セール|キャンペーン|ポイント|開催中|家電まつり|年内ラスト|楽天|tiger|検索|プロフィール)/u.test(compact)
    || /^(?:￥|¥)?[0-9０-９,，.．％%円]+$/u.test(compact);
}
function keepFriendNameLines(lines, canvas) {
  const imageData=canvas?.getContext('2d',{willReadFrequently:true}).getImageData(0,0,canvas.width,canvas.height);
  const candidates=inferCandidateLines(lines).map(line=>{
    const box=line.bbox;
    return {...line,ink:lineInkStrength(imageData,box),x:box?.x0??0,y:box?.y0??0,height:box?box.y1-box.y0:0};
  }).filter(line=>{
    const compact=line.name.normalize('NFKC').replace(/[\s　]/g,'');
    if(lineLooksLikeUi(line.name)||line.confidence<30)return false;
    if(imageData&&line.bbox&&(line.x<canvas.width*.10||line.y<canvas.height*.08))return false;
    return compact.length>0;
  }).sort((a,b)=>a.y-b.y);
  if(candidates.length<2)return candidates.map(({ink,x,y,height,...line})=>line);
  const heights=candidates.map(line=>line.height).filter(value=>value>0), medianHeight=median(heights);
  const closeGaps=[];
  for(let i=1;i<candidates.length;i++){
    const prev=candidates[i-1],line=candidates[i];
    if(Math.abs(line.x-prev.x)<=canvas.width*.055)closeGaps.push(line.y-prev.y);
  }
  const typicalGap=median(closeGaps.filter(gap=>gap>medianHeight*1.2))||median(closeGaps);
  const commentGap=Math.max(medianHeight*1.8,typicalGap*.58);
  return candidates.filter((line,index)=>{
    const previous=candidates.slice(0,index).reverse().find(other=>Math.abs(other.x-line.x)<=canvas.width*.055);
    const closeToPrevious=previous&&line.y-previous.y<commentGap;
    const visiblyLighter=line.ink>0&&previous?.ink>0&&line.ink<previous.ink*.9;
    const lowerConfidence=previous&&line.confidence<=previous.confidence+6;
    if(closeToPrevious&&visiblyLighter&&lowerConfidence)return false;
    const {ink,x,y,height,...person}=line;
    return person.confidence>=30;
  }).map(({ink,x,y,height,...line})=>line);
}
function extractDateCandidates(lines) {
  const found=new Set(), now=new Date();
  const add=(year,month,day)=>{
    const date=new Date(Number(year),Number(month)-1,Number(day));
    if(date.getFullYear()===Number(year)&&date.getMonth()===Number(month)-1&&date.getDate()===Number(day))found.add(localDateValue(date));
  };
  for(const line of lines){
    const text=String(line?.text||line||'').normalize('NFKC').trim();
    if(/^(今日|きょう)(?:[（(].*?[）)])?$/u.test(text))found.add(localDateValue(now));
    if(/^(昨日|きのう)(?:[（(].*?[）)])?$/u.test(text)){const yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);found.add(localDateValue(yesterday));}
    let match=text.match(/(20\d{2})\s*[年./-]\s*(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})\s*日?/u);
    if(match){add(match[1],match[2],match[3]);continue;}
    match=text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/u);
    if(match){add(now.getFullYear(),match[1],match[2]);continue;}
    match=text.match(/(?:^|\s)(\d{1,2})[./-](\d{1,2})(?:日)?(?=$|[\s（(])/u);
    if(match)add(now.getFullYear(),match[1],match[2]);
  }
  return [...found];
}
async function getOcr() {
  if (!window.Tesseract) throw new Error('OCR engine is not bundled');
  if (!ocrWorker) {
    $('#engine-note').textContent = '日本語OCRを起動しています（初回は数秒かかります）';
    ocrWorker = await window.Tesseract.createWorker('jpn', 1, {
      workerPath: './vendor/tesseract/worker.min.js',
      corePath: './vendor/tesseract/core/',
      langPath: './vendor/tesseract/lang/4.0.0_best_int/',
      gzip: true,
      lstmOnly: true,
      logger: message => {
        if (message.status === 'recognizing text') $('#import-progress').textContent = `文字を読み取っています… ${Math.round(message.progress*100)}%`;
      }
    });
  }
  return ocrWorker;
}
function waitFor(target, eventName) { return new Promise((resolve,reject) => { target.addEventListener(eventName,resolve,{once:true}); target.addEventListener('error',reject,{once:true}); }); }
async function processImage(file, worker) {
  const bitmap = await createImageBitmap(file); const maxW=1800, ratio=Math.min(1.5,maxW/bitmap.width);
  const canvas=document.createElement('canvas'); canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
  const originalPixels=ctx.getImageData(0,0,canvas.width,canvas.height);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),histogram=new Uint32Array(256);
  for(let i=0;i<pixels.data.length;i+=4){const y=Math.round(.2126*pixels.data[i]+.7152*pixels.data[i+1]+.0722*pixels.data[i+2]);histogram[y]++;}
  const percentile=p=>{let target=pixels.width*pixels.height*p, sum=0;for(let i=0;i<256;i++){sum+=histogram[i];if(sum>=target)return i;}return 255;};
  const low=percentile(.04),high=percentile(.96),invert=percentile(.5)<128,range=Math.max(48,high-low);
  for(let i=0;i<pixels.data.length;i+=4){let y=Math.round(.2126*pixels.data[i]+.7152*pixels.data[i+1]+.0722*pixels.data[i+2]);if(invert)y=255-y;y=Math.max(0,Math.min(255,Math.round((y-(invert?255-high:low))*255/range)));pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=y;}
  ctx.putImageData(pixels,0,0);
  const {data}=await worker.recognize(canvas, {}, {text:true,blocks:true});
  const lines=data.blocks?.flatMap(block=>block.paragraphs?.flatMap(paragraph=>paragraph.lines)||[])||[];
  let people=keepFriendNameLines(lines,canvas),dates=extractDateCandidates(lines);
  if(people.length<5){
    ctx.putImageData(originalPixels,0,0);
    const fallback=await worker.recognize(canvas, {}, {text:true,blocks:true});
    const fallbackLines=fallback.data.blocks?.flatMap(block=>block.paragraphs?.flatMap(paragraph=>paragraph.lines)||[])||[];
    people=people.concat(keepFriendNameLines(fallbackLines,canvas));
    dates=[...new Set([...dates,...extractDateCandidates(fallbackLines)])];
  }
  return {people,dates};
}
function blobToDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(new Error('画像を準備できませんでした。'));reader.readAsDataURL(blob);});}
async function processImageWithVision(file){
  const bitmap=await createImageBitmap(file),maxDimension=3600,scale=Math.min(1,maxDimension/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const context=canvas.getContext('2d');context.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
  const imageBlob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
  if(!imageBlob)throw new Error('画像を準備できませんでした。');
  const imageData=await blobToDataUrl(imageBlob);
  let response;
  try{response=await fetch('/api/vision-ocr',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({imageData}),cache:'no-store'});}
  catch{const error=new Error('AIサーバーに接続できません。画像は送信されていません。サーバーを再起動し、表示されたURLからENISHIを開き直してください。');error.stopBatch=true;throw error;}
  const payload=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(payload.error||'AIで画像を読み取れませんでした。');error.stopBatch=[401,429,502,503].includes(response.status);throw error;}
  return {people:Array.isArray(payload.people)?payload.people:[],dates:[]};
}
async function checkVisionStatus(){
  let response;
  try{response=await fetch('/api/vision-status',{cache:'no-store'});}
  catch{throw new Error('AIサーバーに接続できません。画像は送信されていません。Macのターミナルで現在のサーバーを停止し、プロジェクトフォルダから npm run start:ai を実行して、表示されたURLからENISHIを開き直してください。');}
  if(!response.ok)throw new Error('AI読み取り用サーバーが古い状態です。サーバーを再起動してください。');
  return response.json();
}
async function processVideo(file, worker) {
  const video=document.createElement('video'); video.muted=true;video.playsInline=true;video.preload='metadata';video.src=URL.createObjectURL(file);
  try {
    await waitFor(video,'loadedmetadata');
    const duration=video.duration||0;if (!duration) return {people:[],dates:[]};
    const frameCount=Math.min(30,Math.max(1,Math.ceil(duration/2.5)));
    const width=Math.min(video.videoWidth,1440);const scale=width/video.videoWidth;
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=Math.round(video.videoHeight*scale);
    const ctx=canvas.getContext('2d',{willReadFrequently:true});let found=[];const dates=new Set();
    for(let i=0;i<frameCount;i++){
      const time=Math.min(Math.max(0.05,duration*(i+0.5)/frameCount),Math.max(0,duration-0.05));
      video.currentTime=time;await waitFor(video,'seeked');ctx.drawImage(video,0,0,canvas.width,canvas.height);
      $('#import-progress').textContent=`動画の${i+1}/${frameCount}枚目を読み取っています…`;
      const {data}=await worker.recognize(canvas, {}, {text:true,blocks:true});
      const lines=data.blocks?.flatMap(block=>block.paragraphs?.flatMap(paragraph=>paragraph.lines)||[])||[];
      const result={people:keepFriendNameLines(lines,canvas),dates:extractDateCandidates(lines)};
      found=found.concat(result.people);result.dates.forEach(date=>dates.add(date));
    }
    return {people:found,dates:[...dates]};
  } finally { URL.revokeObjectURL(video.src);video.remove(); }
}
async function handleMedia(files) {
  if (!files.length) return;
  const progress=$('#import-progress');progress.hidden=false;progress.textContent='日本語OCRを起動しています…';$('#review-area').hidden=true;
  try {
    const useVision=allowCloudOcr&&$('#cloud-ocr').checked;
    const hasCloudImages=useVision&&files.some(file=>file.type.startsWith('image/'));
    if(hasCloudImages){
      progress.textContent='AI読み取りの設定を確認しています…';
      const status=await checkVisionStatus();
      if(!status.configured)throw new Error('OpenAI APIキーが未設定です。npm run start:ai でサーバーを起動してください。');
    }
    let worker=null,candidates=[];const dates=new Set();let processedFiles=0,failedFiles=0,fatalError='';
    for(let i=0;i<files.length;i++){
      const file=files[i];progress.textContent=`${i+1}/${files.length}件目：${file.name}を確認しています…`;
      let result={people:[],dates:[]};
      try {
        if(file.type.startsWith('image/')){
          if(useVision)result=await processImageWithVision(file);
          else {worker ||= await getOcr();result=await processImage(file,worker);}
        } else if(file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name)){
          worker ||= await getOcr();result=await processVideo(file,worker);
        }
        candidates=candidates.concat(result.people);result.dates.forEach(date=>dates.add(date));processedFiles++;
      } catch(error){failedFiles++;if(error.stopBatch){fatalError=error.message;failedFiles+=files.length-i-1;break;}}
    }
    progress.hidden=true;$('#engine-note').textContent=fatalError||'AIで読み取った名前を確認してください。候補は保存前に修正できます。';openReview(candidates,[...dates],{processedFiles,failedFiles});
    if(fatalError)$('#engine-note').textContent=fatalError;
  } catch(error) {
    progress.hidden=false;progress.textContent=error.message||'読み取りを開始できませんでした。通信状態と空き容量をご確認ください。';
    $('#engine-note').textContent='画像は名前抽出のためOpenAI APIへ送信されます。動画のOCRは端末内で処理します。';
  }
}

$('#open-add').addEventListener('click', () => openPerson());
$('#empty-add').addEventListener('click', () => openPerson());
$('#open-import').addEventListener('click', openImport); $('#nav-import').addEventListener('click', openImport);
$('#search').addEventListener('input', render);
$('#priority-filter').addEventListener('change',render);
$('#select-visible').addEventListener('change',event=>{
  const visible=contacts.filter(matchesCurrentFilters);
  for(const person of visible){if(event.target.checked)selectedIds.add(person.id);else selectedIds.delete(person.id);}
  render();
});
$('#bulk-delete').addEventListener('click',removeSelected);
const sortSelect = $('#sort-order');
try {
  const savedSort = localStorage.getItem('enishi.sort.v1');
  const compatibleSort = savedSort === 'kana' ? 'kana-asc' : savedSort === 'added' ? 'added-asc' : savedSort;
  if (['kana-asc', 'kana-desc', 'added-asc', 'added-desc', 'last-asc', 'last-desc', 'priority-asc', 'priority-desc'].includes(compatibleSort)) sortSelect.value = compatibleSort;
} catch {}
sortSelect.addEventListener('change', () => {
  try { localStorage.setItem('enishi.sort.v1', sortSelect.value); } catch {}
  render();
});
$('#person-form').addEventListener('submit', event => {
  event.preventDefault();const existingId=$('#person-id').value;
  const person={id:existingId||id(),name:$('#person-name').value.trim(),company:$('#person-company').value.trim(),note:$('#person-note').value.trim(),priority:priorityValue($('#person-priority').value),lastContactDate:isIsoDate($('#person-last-contact').value)?$('#person-last-contact').value:'',nextAppointmentDate:isIsoDate($('#person-next-appointment').value)?$('#person-next-appointment').value:'',createdAt:contacts.find(p=>p.id===existingId)?.createdAt||new Date().toISOString()};
  const duplicate=contacts.find(p=>p.id!==person.id&&normalized(p.name)===normalized(person.name));
  if(duplicate){if(!confirm(`「${duplicate.name}」が登録済みです。情報をまとめますか？`))return;duplicate.company ||= person.company;duplicate.note=[duplicate.note,person.note].filter(Boolean).join('\n');duplicate.priority=person.priority;duplicate.lastContactDate=person.lastContactDate||duplicate.lastContactDate||'';duplicate.nextAppointmentDate=person.nextAppointmentDate||duplicate.nextAppointmentDate||'';if(existingId)contacts.splice(contacts.findIndex(p=>p.id===existingId),1);}
  else {const index=contacts.findIndex(p=>p.id===person.id);if(index>=0)contacts[index]=person;else contacts.push(person);}
  persist();personDialog.close();showToast('連絡先を保存しました。');
});
$('#export-csv').addEventListener('click',exportCsv);$('#backup-data').addEventListener('click',backup);
const chatgptCsvDialog=$('#chatgpt-csv-dialog');
const sheetExportDialog=$('#sheet-export-dialog');
$('#open-chatgpt-csv').addEventListener('click',()=>chatgptCsvDialog.showModal());
$('#open-chatgpt-quick').addEventListener('click',()=>chatgptCsvDialog.showModal());
$('#copy-chatgpt-prompt').addEventListener('click',()=>copyTransferText($('#chatgpt-prompt').value,chatgptCsvDialog,$('#chatgpt-copy-status')));
$('#launch-chatgpt').addEventListener('click',()=>copyTransferText($('#chatgpt-prompt').value,chatgptCsvDialog,$('#chatgpt-copy-status')));
$('#import-chatgpt-result').addEventListener('click',receiveChatgptResult);
$('#select-all-import').addEventListener('click',()=>{
  const checks=$$('#review-list input[type=checkbox]');
  const select=checks.some(check=>!check.checked);
  checks.forEach(check=>{check.checked=select;});
});
$('#open-sheet-export').addEventListener('click',()=>sheetExportDialog.showModal());
$('#google-client-id').value=googleClientId();
$('#save-google-client-id').addEventListener('click',()=>{
  const value=$('#google-client-id').value.trim();
  const status=$('#google-export-status');
  if(!validGoogleClientId(value)){status.textContent='有効なウェブ用OAuthクライアントIDを入力してください。';return;}
  try{
    localStorage.setItem(GOOGLE_ID_KEY,value);
    $('#google-setup').open=false;
    status.textContent='設定を保存しました。Google連携を準備してください。';
    $('#prepare-google').hidden=false;$('#write-google-sheet').hidden=true;
  }catch{status.textContent='設定を保存できませんでした。';}
});
$('#prepare-google').addEventListener('click',prepareGoogle);
$('#write-google-sheet').addEventListener('click',authorizeGoogleSheet);
$('#copy-sheet-table').addEventListener('click',()=>{
  const status=$('#sheet-copy-status');
  if(!contacts.length){status.textContent='書き出す連絡先がありません。先に連絡先を登録してください。';return;}
  const table=exportRows().map(row=>row.map(sheetCell).join('\t')).join('\n');
  copyTransferText(table,sheetExportDialog,status,'コピーしました。次に Google スプレッドシートを開いてください。');
});
$('#sheet-download-csv').addEventListener('click',exportCsv);
$('#restore-data').addEventListener('click',()=>$('#restore-file').click());$('#restore-file').addEventListener('change',event=>{if(event.target.files[0])restore(event.target.files[0]);event.target.value='';});
$('#import-csv-data').addEventListener('click',()=>$('#import-csv-file').click());$('#import-csv-file').addEventListener('change',event=>{if(event.target.files[0])importCsv(event.target.files[0]);event.target.value='';});
$('#media-files').addEventListener('change',event=>handleMedia([...event.target.files]));$('#save-imported').addEventListener('click',saveImported);
$('#privacy-button').addEventListener('click',()=>$('#privacy-dialog').showModal());
const guideDialog = $('#guide-dialog');
$('#open-guide').addEventListener('click',()=>guideDialog.showModal());
$$('[data-guide-action]').forEach(button=>button.addEventListener('click',()=>{
  const action=button.dataset.guideAction;
  guideDialog.close();
  if(action==='add')openPerson();
  else if(action==='import')openImport();
  else if(action==='people')$('#people').scrollIntoView({behavior:'smooth',block:'start'});
  else if(action==='data')$('#data').scrollIntoView({behavior:'smooth',block:'start'});
  else if(action==='chatgpt')chatgptCsvDialog.showModal();
}));
$$('[data-close]').forEach(button=>button.addEventListener('click',()=>button.closest('dialog').close()));
$('#person-dialog').addEventListener('click',event=>{if(event.target===personDialog)personDialog.close();});
$('#import-dialog').addEventListener('click',event=>{if(event.target===importDialog)importDialog.close();});
$('#privacy-dialog').addEventListener('click',event=>{if(event.target===event.currentTarget)event.currentTarget.close();});
guideDialog.addEventListener('click',event=>{if(event.target===guideDialog)guideDialog.close();});
render();
configureDeployment();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js').catch(()=>{});
})();
