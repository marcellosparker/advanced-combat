"use strict";
// ============================================================
// Battlemax — online multiplayer (invite link, async turns with live updates)
// The host is Crimson and moves first; whoever opens the invite link is Azure.
// Each turn the mover's device sends the whole game state; the server checks it is
// their turn and that nobody else moved in between (version number), then stores it.
// Supabase Realtime pushes the new state to the opponent the moment it lands.
// ============================================================
const Net = (() => {
  const sb = () => (typeof Online !== 'undefined' && Online.configured ? Online.client() : null);
  const LOCAL = id => 'advcombat.online.' + id;          // my in-progress turn, so a reload doesn't lose moves
  const LOCAL_FIELDS = ['me', 'matchId', 'version', 'status', 'opp', 'code', 'resultAt', 'tracked', 'trackedEnd', 'sending'];
  let channel = null, mine = [], pollTimer = 0;
  // what to pick up after the player signs in (kept for 30 minutes so it survives confirming an email in another tab)
  const PEND = 'advcombat.netPending';
  const setPending = v => { try { v ? localStorage.setItem(PEND, JSON.stringify(Object.assign({ at: Date.now() }, v))) : localStorage.removeItem(PEND); } catch(e){} };
  const takePending = () => { try { const v = JSON.parse(localStorage.getItem(PEND) || 'null'); localStorage.removeItem(PEND); return v && Date.now() - v.at < 30 * 60 * 1000 ? v : null; } catch(e){ return null; } };
  const TRASH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const inviteUrl = code => `${location.origin}/?join=${code}`;
  const isOnline = () => G && G.mode === 'online';
  const oppSide = () => (G.me === 'red' ? 'blue' : 'red');

  // ---------- state in / out ----------
  function payload(){
    G.rng = rngState;
    const st = {};
    for (const k in G) if (!LOCAL_FIELDS.includes(k)) st[k] = G[k];
    return st;
  }
  function apply(row, opts){
    opts = opts || {};
    const me = row.me || (row.red_id && row.red_id === Online.userId() ? 'red' : (G && G.matchId === row.id ? G.me : 'blue'));
    let st = row.state;
    // a reload mid-turn: prefer my saved moves if they build on the same server version
    try {
      const loc = JSON.parse(localStorage.getItem(LOCAL(row.id)) || 'null');
      if (loc && loc.version === row.version && row.turn === me && !row.winner) st = loc.state;
    } catch(e){}
    G = Object.assign({}, st, { mode: 'online', me, matchId: row.id, version: row.version, status: row.status,
      opp: row.opponent || (G && G.matchId === row.id ? G.opp : null), code: row.code });
    if (row.winner && !G.over){ G.over = row.winner; G.winBy = row.win_by || G.winBy || 'resign'; }
    rngState = G.rng || 1;
    if (MAPS[G.map]) ROWS = MAPS[G.map].rows;
    ui = { mode: 'idle' };
    if (!opts.quiet) { closeModal(); }
    resize(); refresh();
    updateTitle();
  }
  function saveLocal(){
    if (!isOnline() || !G.matchId) return;
    try { localStorage.setItem(LOCAL(G.matchId), JSON.stringify({ version: G.version, state: payload() })); } catch(e){}
  }
  function clearLocal(id){ try { localStorage.removeItem(LOCAL(id)); } catch(e){} }

  // ---------- server calls ----------
  async function rpc(name, args){
    const c = sb(); if (!c) throw new Error('Online play is not available right now.');
    const { data, error } = await c.rpc(name, args || {});
    if (error) throw error;
    return data;
  }
  async function fetchRow(id){
    const c = sb();
    const { data, error } = await c.from('matches').select('id, code, status, map, state, turn, day, version, winner, win_by, red, blue').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    data.me = data.red === Online.userId() ? 'red' : 'blue';
    const m = mine.find(x => x.id === id); if (m) data.opponent = m.opponent;
    if (!data.opponent){ const oid = data.me === 'red' ? data.blue : data.red; if (oid){ const p = await c.from('profiles').select('display_name').eq('id', oid).maybeSingle(); if (p.data) data.opponent = p.data.display_name; } }
    return data;
  }
  async function submit(){
    if (!isOnline() || G.sending) return;
    if (G.turn === G.me && !G.over) return;          // only after ending a turn or winning
    if (G.status !== 'active') return;
    G.sending = true; updatePanel();
    const id = G.matchId;
    try {
      const v = await rpc('submit_turn', { p_id: id, p_version: G.version, p_state: payload() });
      if (G && G.matchId === id){ G.version = v; G.sending = false; if (G.over) G.status = 'done'; }
      clearLocal(id);
    } catch(e){
      if (G && G.matchId === id) G.sending = false;
      toast(e.code === '40001' ? 'Your opponent’s game moved on. Reloading…' : 'Could not send your turn. Retrying…', true);
      if (e.code === '40001'){ const row = await fetchRow(id).catch(() => null); if (row) apply(row); }
      else setTimeout(() => { if (G && G.matchId === id && !G.sending) submit(); }, 4000);
    }
    updatePanel(); refreshMine();
  }

  // ---------- live updates ----------
  function listen(){
    const c = sb(); if (!c || channel || !Online.userId()) return;
    channel = c.channel('my-matches')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, ev => onChange(ev.new))
      .subscribe();
  }
  function stopListening(){ if (channel){ try { sb().removeChannel(channel); } catch(e){} channel = null; } }
  async function onChange(row){
    if (!row || !row.id) return;
    const uid = Online.userId(); if (!uid || (row.red !== uid && row.blue !== uid)) return;
    row.me = row.red === uid ? 'red' : 'blue';
    if (isOnline() && G.matchId === row.id){
      if (row.version <= G.version) return;
      const joined = G.status === 'waiting' && row.status === 'active';
      if (joined){
        // opponent arrived: keep any local look but take their commander pick
        const full = await fetchRow(row.id); if (full) apply(full, { quiet: true });
        SND.play('horn'); toast(`${esc(G.opp || 'Your opponent')} joined. Your move!`, true);
        return;
      }
      const full = await fetchRow(row.id); if (!full) return;
      apply(full, { quiet: true });
      if (!G.over && G.turn === G.me){ SND.play('horn'); toast(`Day ${G.day} · Your turn`, true); }
    } else {
      await refreshMine();
      const m = mine.find(x => x.id === row.id);
      if (m && m.status === 'active' && m.turn === m.me) toast(`Your turn vs ${esc(m.opponent || 'opponent')} · open New game vs Invite`, true);
      if (m && m.status === 'active' && row.version === 1) toast(`${esc(m.opponent || 'Someone')} joined your game`, true);
    }
  }
  async function refreshMine(){
    if (!sb() || !Online.userId()){ mine = []; updateTitle(); return mine; }
    try { mine = await rpc('my_matches') || []; } catch(e){}
    updateTitle();
    return mine;
  }
  function yourTurnCount(){ return mine.filter(m => m.status === 'active' && m.turn === m.me).length; }
  function updateTitle(){
    const n = yourTurnCount();
    document.title = (n ? `(${n}) ` : '') + document.title.replace(/^\(\d+\)\s*/, '');
    const b = $('menuBtn'); if (b) b.classList.toggle('ping', n > 0);
  }
  // a slow poll as a safety net in case the live connection drops
  function startPolling(){
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      if (document.hidden || !Online.userId()) return;
      if (isOnline() && G.matchId && !G.over && G.turn !== G.me){
        const row = await fetchRow(G.matchId).catch(() => null);
        if (row && row.version > G.version) onChange(row);
      } else refreshMine();
    }, 30000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Online.userId()){ refreshMine(); if (isOnline() && G.matchId && !G.over) fetchRow(G.matchId).then(r => { if (r && r.version > G.version) onChange(r); }).catch(() => {}); } });

  // ---------- lobby ----------
  function needSignIn(code){
    setPending(code ? { join: code } : { lobby: 1 });
    modal(`<h2>New game vs Invite</h2><p>${code ? 'Sign in to accept this invite.' : 'Sign in to play a friend online.'} Online games are saved to your account, so you can take your turn from any device.</p><div class="row"><button class="pri" id="nSign">Sign in or create account</button></div><div class="row"><button id="mBack">Back</button></div>`, false, 'scroll');
    $('nSign').onclick = () => Online.openAccount();
    $('mBack').onclick = () => { setPending(null); openMenu(); };
  }
  async function openLobby(){
    if (!sb()) { modal(`<h2>New game vs Invite</h2><p>Online play is not available right now.</p><div class="row"><button id="mBack">Back</button></div>`, false, 'scroll'); $('mBack').onclick = openMenu; return; }
    if (!Online.userId()) return needSignIn();
    modal(`<h2>New game vs Invite</h2><p class="optnote">Pick a map and commander, then send your friend the invite link. Take your turns whenever you like; when you’re both here it’s live.</p>
      <div class="row"><button class="pri" id="nNew">Create invite</button></div>
      <div class="optcap"><span>Your games</span></div><div id="nList" class="nlist"><p class="optnote">Loading…</p></div>
      <div class="row"><button id="mBack">Back</button></div>`, false, 'scroll left');
    $('nNew').onclick = () => pickMap('online');
    $('mBack').onclick = openMenu;
    await refreshMine();
    renderList();
  }
  const MAPN = id => (MAPS[id] || MAPS.classic).name;
  function renderList(){
    const el = $('nList'); if (!el) return;
    el.classList.add('nlist');
    if (!mine.length){ el.innerHTML = '<p class="optnote">No games vs friends yet. Create an invite and send the link to a friend.</p>'; return; }
    el.innerHTML = mine.map(m => {
      const opp = m.opponent ? esc(m.opponent) : 'Waiting for opponent';
      let state, cls;
      if (m.status === 'waiting'){ state = 'Invite sent'; cls = 'wait'; }
      else if (m.status === 'active'){ state = m.turn === m.me ? 'Your turn' : 'Their turn'; cls = m.turn === m.me ? 'go' : 'wait'; }
      else { const won = m.winner === m.me; state = (won ? 'Won' : 'Lost') + (m.win_by === 'resign' ? ' · resigned' : ''); cls = won ? 'won' : 'lost'; }
      const myCo = m.co && m.co[m.me], name = myCo && COS[myCo] ? COS[myCo].n : '';
      const del = m.status === 'waiting' && m.me === 'red' ? `<button class="ndel" data-del="${m.id}" aria-label="Delete this invite" title="Delete invite">${TRASH}</button>` : '';
      return `<div class="nitem"><button class="nrow" data-id="${m.id}"><span class="nmain"><b>${m.status === 'waiting' ? 'Open invite' : 'vs ' + opp}</b><small>${esc(MAPN(m.map))} · Day ${m.day}${name ? ' · ' + esc(name) : ''}</small></span><span class="nstate ${cls}">${state}</span></button>${del}</div>`;
    }).join('');
    el.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openMatch(b.dataset.id));
    el.querySelectorAll('[data-del]').forEach(b => b.onclick = () => deleteInvite(b.dataset.del, b));
  }
  async function deleteInvite(id, btn){
    const row = btn.closest('.nitem');
    if (!btn.classList.contains('sure')){   // second tap confirms, so a stray tap can't delete
      btn.classList.add('sure'); btn.textContent = 'Delete?';
      setTimeout(() => { if (btn.isConnected){ btn.classList.remove('sure'); btn.innerHTML = TRASH; } }, 3000);
      return;
    }
    btn.disabled = true;
    try {
      await rpc('resign_match', { p_id: id });   // for an invite nobody has joined, this cancels it
      clearLocal(id);
      if (row) row.remove();
      mine = mine.filter(m => m.id !== id); updateTitle();
      if (!mine.length) renderList();
      if (isOnline() && G.matchId === id){ newGame('ai', settings.luck, settings.fog, {red:'vance', blue:'bruna'}); resize(); refresh(); }
      toast('Invite deleted. The link no longer works.');
    } catch(e){ btn.disabled = false; toast(e.message || 'Could not delete that invite', true); }
  }
  // fills a games list inside another screen (My games)
  async function fillList(){ await refreshMine(); renderList(); }
  async function openMatch(id){
    try {
      const row = await fetchRow(id);
      if (!row) return toast('Game not found');
      vicShownFor = null;
      apply(row);
      if (G.status === 'waiting') showInvite();
      else if (!G.over && G.turn === G.me) toast(`Day ${G.day} · Your turn`, true);
    } catch(e){ toast(e.message || 'Could not open that game', true); }
  }

  // ---------- create ----------
  // called by pickCOs(…, 'online') once the host has chosen a map and commander
  async function create(mapId, redCo){
    if (!Online.userId()) return needSignIn();
    const blueCo = 'vance';   // placeholder until the opponent picks
    newGame('online', settings.luck, settings.fog, { red: redCo, blue: blueCo }, mapId);
    G.me = 'red'; G.status = 'waiting';
    try {
      const r = await rpc('create_match', { p_state: payload(), p_map: mapId });
      G.matchId = r.id; G.code = r.code; G.version = r.version;
      Online.track('game_start', { gid: G.gid, mode: 'online', co: { red: redCo }, fog: !!G.fog, luck: !!G.luck, map: mapId });
      resize(); refresh(); refreshMine(); listen();
      showInvite();
    } catch(e){ toast(e.message || 'Could not create the game', true); openLobby(); }
  }
  function showInvite(){
    const url = inviteUrl(G.code);
    modal(`<h2>Invite a friend</h2><p>Send your friend this link. When they open it they’ll play <b>Azure</b>. You play <b>Crimson</b> and move first once they join.</p>
      <div class="row">${navigator.share ? '<button class="pri" id="nShare">Share invite link</button>' : ''}<button ${navigator.share ? '' : 'class="pri" '}id="nCopy">Copy link</button></div>
      <p class="optnote">We’ll let you know here when they join. You can find this game later under New game vs Invite.</p>
      <div class="row"><button id="mClose">Done</button></div>`, false, 'scroll');
    $('nCopy').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch(e){ prompt('Copy this link', url); } };
    if ($('nShare')) $('nShare').onclick = () => navigator.share({ title: 'Battlemax', text: 'Battle me in Battlemax! Join my game:', url }).catch(() => {});
    $('mClose').onclick = closeModal;
  }

  // ---------- join ----------
  async function handleJoin(code){
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (!code) return;
    if (!sb()) return;
    if (!Online.userId()) return needSignIn(code);
    let p;
    try { p = await rpc('match_preview', { p_code: code }); } catch(e){ return toast('Could not load that invite', true); }
    if (!p) return toast('That invite code doesn’t exist', true);
    if (p.mine) return openMatch(p.id);
    if (p.full || p.status !== 'waiting') return toast('That game already has two players', true);
    const host = p.red_name || 'Your friend', hostCo = COS[p.red_co] ? COS[p.red_co].n : '';
    coPickSide = 'blue';
    let h = `<h2 style="color:${SIDES.blue.d}">${sideTag('blue', 'big')}: choose a commander</h2>
      <p class="optnote">${esc(host)} invited you to <b>${esc(MAPN(p.map))}</b>. They play ${esc(hostCo)} for Crimson and move first.${p.fog ? ' Fog of war is on.' : ''}</p><div class="grid one">`;
    for (const id in COS) h += `<button data-co="${id}">${coCard(id)}</button>`;
    h += `</div><div class="row"><button id="mBack">Cancel</button></div>`;
    modal(h, false, 'scroll');
    $('mBack').onclick = openMenu;
    $('card').querySelectorAll('[data-co]').forEach(b => b.onclick = async () => {
      try {
        const id = await rpc('join_match', { p_code: code, p_co: b.dataset.co });
        Online.track('game_start', { mode: 'online', co: { blue: b.dataset.co }, map: p.map, joined: true });
        await refreshMine(); listen();
        await openMatch(id);
        toast(`You joined ${esc(host)}’s game. Waiting for their first move.`, true);
      } catch(e){ toast(e.message || 'Could not join', true); }
    });
  }

  // ---------- resign ----------
  function confirmResign(){
    modal(`<h2>Resign?</h2><p>Your opponent wins this game.</p><div class="row"><button class="pri" id="nYes">Resign</button><button id="mClose">Keep playing</button></div>`, false, 'scroll');
    $('mClose').onclick = closeModal;
    $('nYes').onclick = async () => {
      const id = G.matchId;
      try { await rpc('resign_match', { p_id: id }); clearLocal(id); const row = await fetchRow(id); if (row) apply(row); refreshMine(); }
      catch(e){ toast(e.message || 'Could not resign', true); }
    };
  }

  // ---------- panel text while it isn't your move ----------
  function panelFor(){
    if (!isOnline() || G.over) return null;
    const opp = esc(G.opp || 'your opponent');
    if (G.status === 'waiting') return { html: 'Waiting for your friend to open the invite link. You’ll move first once they join.', btns: [{ l: 'Send invite', c: 'pri', f: showInvite }, { l: 'Games', f: openLobby }] };
    if (G.sending) return { html: 'Sending your turn…', btns: [] };
    if (G.turn !== G.me) return { html: `<b>${opp}</b> is taking their turn as ${sideTag(G.turn)}. You can close this. Their moves show up the moment they end their turn.`, btns: [{ l: 'Games', f: openLobby }, { l: 'Resign', f: confirmResign }] };
    return null;
  }

  // ---------- boot ----------
  function onAuth(){
    if (Online.userId()){
      refreshMine(); listen(); startPolling();
      const p = takePending();
      // let the sign-in panel close first, then carry on where the player left off
      if (p && p.join) setTimeout(() => handleJoin(p.join), 350);
      else if (p && p.lobby) setTimeout(() => openLobby(), 350);
      else checkUrl();
    } else { stopListening(); mine = []; updateTitle(); }
  }
  let urlChecked = false;
  function checkUrl(){
    if (urlChecked) return; urlChecked = true;
    const q = new URLSearchParams(location.search), code = q.get('join');
    if (!code) return;
    try { history.replaceState(null, '', location.pathname); } catch(e){}
    handleJoin(code);
  }
  // signed-out visitors opening an invite: ask them to sign in, then continue
  setTimeout(() => {
    if (urlChecked || Online.userId()) return;
    const code = new URLSearchParams(location.search).get('join');
    if (code && Online.configured){ urlChecked = true; try { history.replaceState(null, '', location.pathname); } catch(e){} needSignIn(code.toUpperCase()); }
  }, 2500);

  return { openLobby, create, submit, saveLocal, panelFor, onAuth, confirmResign, isOnline, handleJoin, fillList };
})();
