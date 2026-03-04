import { useState, useEffect } from "react";

// ─── Supabase設定 ───────────────────────────────
const SUPABASE_URL = "https://tmairwrpprjmgdfytver.supabase.co";
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRtYWlyd3JwcHJqbWdkZnl0dmVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzIzMzM5NDYsImV4cCI6MjA4NzkwOTk0Nn0.WIl0lwQGUrdOL1fxtm8ltkWGl2K7S3T4mlv_qKPB6e4";

const sb = async (path, options = {}) => {
  const { token, headers: extraHeaders, ...rest } = options;
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    headers: {
      "apikey": SUPABASE_ANON,
      "Content-Type": "application/json",
      "Prefer": "return=representation",
      ...(token ? { "Authorization": `Bearer ${token}` } : {}),
      ...(extraHeaders || {}),
    },
    ...rest,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || res.statusText);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
};

const sbAuth = async (path, body) => {
  const res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
    method: "POST",
    headers: { "apikey": SUPABASE_ANON, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (data.error || data.error_code) throw new Error(data.msg || data.error_description || data.error);
  return data;
};

// ─── Claude (Anthropic) API ────────────────────────────────
const callClaude = async (apiKey, messages, system = "") => {
  const body = { model: "claude-sonnet-4-20250514", max_tokens: 1000, messages };
  if (system) body.system = system;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data.content?.map((c) => c.text || "").join("") || "";
};

// ─── 定数 ──────────────────────────────────────
const PAGES = ["プロフィール", "相手を追加", "相手一覧", "メッセージ"];
const TONES = ["明るい", "かわいい", "知的", "情熱的", "落ち着いた", "ユーモラス"];
const emptyProfile = { name: "", age: "", job: "", hobby: "", personality: "", lookingFor: "", selfIntro: "" };
const emptyPartner = { name: "", age: "", job: "", hobby: "", personality: "", lookingFor: "", selfIntro: "" };

// ════════════════════════════════════════════════
export default function App() {
  // Auth
  const [session, setSession] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authDone, setAuthDone] = useState(false);

  // App
  const [page, setPage] = useState(0);

  // APIキー
  const [apiKey, setApiKey] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [apiKeyError, setApiKeyError] = useState("");
  const [apiKeyVerifying, setApiKeyVerifying] = useState(false);
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);

  // プロフィール
  const [myProfile, setMyProfile] = useState(emptyProfile);
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState(emptyProfile);
  const [aiProfileAnalysis, setAiProfileAnalysis] = useState("");
  const [analyzingProfile, setAnalyzingProfile] = useState(false);

  // 相手
  const [partners, setPartners] = useState([]);
  const [newPartner, setNewPartner] = useState(emptyPartner);
  const [editingPartnerId, setEditingPartnerId] = useState(null);
  const [partnerDraft, setPartnerDraft] = useState(null);
  const [analyzingPartner, setAnalyzingPartner] = useState(null);

  // メッセージ
  const [selectedPartner, setSelectedPartner] = useState(null);
  const [incomingMsg, setIncomingMsg] = useState("");
  const [msgTone, setMsgTone] = useState("明るい");
  const [msgOrder, setMsgOrder] = useState("");
  const [suggestions, setSuggestions] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState(null);

  // ── セッション復元 ──
  useEffect(() => {
    const saved = localStorage.getItem("koi_session");
    if (saved) {
      try {
        const s = JSON.parse(saved);
        if (s.expires_at * 1000 > Date.now()) setSession(s);
        else localStorage.removeItem("koi_session");
      } catch { localStorage.removeItem("koi_session"); }
    }
  }, []);

  // ── セッション確立後にデータ読み込み ──
  useEffect(() => {
    if (!session) return;
    const savedKey = localStorage.getItem(`koi_api_key_${session.user.id}`);
    if (savedKey) setApiKey(savedKey);
    loadProfile();
    loadPartners();
  }, [session?.user?.id]);

  // ─── DB操作 ───────────────────────────────────
  const loadProfile = async () => {
    try {
      const rows = await sb(`/profiles?user_id=eq.${session.user.id}&limit=1`, { token: session.access_token });
      if (rows?.length > 0) setMyProfile(rows[0]);
    } catch (e) { console.error(e); }
  };

  const saveProfile = async (profile) => {
    try {
      const exists = await sb(`/profiles?user_id=eq.${session.user.id}&limit=1`, { token: session.access_token });
      if (exists?.length > 0) {
        await sb(`/profiles?user_id=eq.${session.user.id}`, { method: "PATCH", token: session.access_token, body: JSON.stringify({ ...profile, user_id: session.user.id }) });
      } else {
        await sb(`/profiles`, { method: "POST", token: session.access_token, body: JSON.stringify({ ...profile, user_id: session.user.id }) });
      }
    } catch (e) { console.error(e); }
  };

  const loadPartners = async () => {
    try {
      const rows = await sb(`/partners?user_id=eq.${session.user.id}&order=created_at.asc`, { token: session.access_token });
      if (rows) setPartners(rows.map((r) => ({ ...r, history: r.history || [], analysis: r.analysis || "" })));
    } catch (e) { console.error(e); }
  };

  const savePartner = async (partner) => {
    try {
      const row = await sb(`/partners`, { method: "POST", token: session.access_token, body: JSON.stringify({ ...partner, user_id: session.user.id, history: [], summary: "", analysis: "" }) });
      return row?.[0];
    } catch (e) { console.error(e); }
  };

  const updatePartner = async (id, data) => {
    try {
      await sb(`/partners?id=eq.${id}`, { method: "PATCH", token: session.access_token, body: JSON.stringify(data) });
    } catch (e) { console.error(e); }
  };

  // ─── Auth ────────────────────────────────────
  const handleAuth = async () => {
    setAuthLoading(true);
    setAuthError("");
    try {
      if (authMode === "register") {
        await sbAuth("/signup", { email: authEmail, password: authPassword });
        setAuthDone(true);
      } else {
        const data = await sbAuth("/token?grant_type=password", { email: authEmail, password: authPassword });
        const s = { access_token: data.access_token, expires_at: data.expires_at, user: data.user };
        localStorage.setItem("koi_session", JSON.stringify(s));
        setSession(s);
      }
    } catch (e) { setAuthError(e.message); }
    setAuthLoading(false);
  };

  const logout = () => {
    localStorage.removeItem("koi_session");
    setSession(null);
    setMyProfile(emptyProfile);
    setPartners([]);
    setApiKey("");
  };

  // ─── APIキー ─────────────────────────────────
const verifyAndSaveKey = async () => {
  setApiKeyVerifying(true);
  setApiKeyError("");
  try {
    await callClaude(apiKeyInput.trim(), [{ role: "user", content: "hi" }]);
    localStorage.setItem(`koi_api_key_${session.user.id}`, apiKeyInput.trim());
    setApiKey(apiKeyInput.trim());
    setApiKeyInput("");
    setShowApiKeyModal(false);
  } catch (e) { setApiKeyError("APIキーが無効です。正しいキーを入力してください。"); }
  setApiKeyVerifying(false);
};
  // ─── AI機能 ──────────────────────────────────
  const analyzeMyProfile = async () => {
    setAnalyzingProfile(true);
    const history = partners.flatMap((p) => (p.history || []).map((h) => `[${p.name}へ]: ${h}`)).join("\n");
    const text = await callClaude(apiKey,
      [{ role: "user", content: `プロフィール:\n名前:${myProfile.name} 年齢:${myProfile.age} 職業:${myProfile.job} 趣味:${myProfile.hobby} 性格:${myProfile.personality}\n自己紹介:${myProfile.selfIntro}\n\nメッセージ履歴:\n${history || "なし"}\n\nこの人の魅力・特徴・改善点を分析してください。` }],
      "あなたはマッチングアプリの恋愛コーチです。日本語で簡潔に分析してください。"
    );
    setAiProfileAnalysis(text);
    setAnalyzingProfile(false);
  };

  const analyzePartner = async (partner) => {
    setAnalyzingPartner(partner.id);
    const history = (partner.history || []).join("\n");
    const text = await callClaude(apiKey,
      [{ role: "user", content: `プロフィール:\n名前:${partner.name} 年齢:${partner.age} 職業:${partner.job} 趣味:${partner.hobby} 性格:${partner.personality}\n自己紹介:${partner.selfIntro}\n\nメッセージ履歴:\n${history || "なし"}\n\nこの人の人物像・性格・価値観・攻略ヒントを分析してください。` }],
      "あなたはマッチングアプリの恋愛コーチです。日本語で分析してください。"
    );
    setPartners((prev) => prev.map((p) => p.id === partner.id ? { ...p, analysis: text } : p));
    await updatePartner(partner.id, { analysis: text });
    setAnalyzingPartner(null);
  };

  const generateMessages = async () => {
    if (!selectedPartner || !incomingMsg) return;
    setGenerating(true);
    setSuggestions([]);
    const partner = partners.find((p) => p.id === selectedPartner);
    const text = await callClaude(apiKey,
  [{ role: "user", content: `相手からのメッセージ:「${incomingMsg}」\n\n【相手の情報（参考程度に）】${partner.name} ${partner.age}歳 ${partner.job} 趣味:${partner.hobby} 自己紹介:${partner.selfIntro}\n【自分の情報（参考程度に）】${myProfile.name} ${myProfile.age}歳 ${myProfile.job} 趣味:${myProfile.hobby}\n\nトーン:${msgTone} / オーダー:${msgOrder || "なし"}\n相手のメッセージは${incomingMsg.length}文字です。返信は${incomingMsg.length - 10}文字以上にしてください。\n\n返信メッセージを3つ提案してください。` }],
`あなたはマッチングアプリのメッセージ作成の専門家です。

【絶対に守るルール】
・相手のメッセージに話題がある場合（質問・出来事・感想など）→その話題「だけ」で返す。プロフィールに触れることは絶対禁止
・相手のメッセージに話題がない場合（挨拶のみ・短い返事など）→相手のプロフィールから自然な話題を1つだけ選んで振る

【その他のルール】
・相手から質問されている場合は、まず簡潔に答える（長々と自分の話をしない）
・必ず最後はYes/Noや一言で答えられるシンプルな質問で締める
・答えるのに手間がかかる質問（エピソード・思い出など）はしない
・自分語りや自分のエピソードを長々と書かない
・人間が普通に送るような自然で短めの文章にする
・トーン指定は必ず文体に反映させる。「明るい」なら元気でポジティブな表現、「かわいい」なら語尾や絵文字でかわいらしく、「知的」なら落ち着いた丁寧な言葉遣い、「情熱的」なら熱量のある表現、「落ち着いた」なら穏やかでシンプルに、「ユーモラス」なら軽いジョークや笑いを交える
・3つの候補はそれぞれ質問の切り口・絵文字の有無・テンション感を変えて、選ぶ楽しさを出す
・返信メッセージの文字列だけのJSON配列で返す。例：["メッセージ1","メッセージ2","メッセージ3"]`
    );
    try {
      const parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
      // オブジェクト配列の場合、文字列に正規化する
      const normalized = parsed.map((item) =>
        typeof item === "string" ? item : item.message || item.text || item.content || JSON.stringify(item)
    );
    setSuggestions(normalized);
    } catch (e) { setSuggestions([text]); }
    setGenerating(false);
  };

  const copyAndSave = async (msg, idx) => {
    await navigator.clipboard.writeText(msg);
    setCopiedIdx(idx);
    const partner = partners.find((p) => p.id === selectedPartner);
    const updatedHistory = [...(partner.history || []), msg];
    const summarized = await callClaude(apiKey,
      [{ role: "user", content: `以下のメッセージ履歴を1〜2文で要約:\n${updatedHistory.join("\n")}` }],
      "簡潔な日本語で要約してください。"
    );
    setPartners((prev) => prev.map((p) => p.id === selectedPartner ? { ...p, history: updatedHistory, summary: summarized } : p));
    await updatePartner(selectedPartner, { history: updatedHistory, summary: summarized });
    setTimeout(() => setCopiedIdx(null), 2000);
  };

  const addPartner = async () => {
    if (!newPartner.name) return;
    const saved = await savePartner(newPartner);
    if (saved) setPartners((prev) => [...prev, { ...saved, history: [], analysis: "" }]);
    setNewPartner(emptyPartner);
    setPage(2);
  };

  // ════ 未ログイン画面 ═══════════════════════════
  if (!session) {
    return (
      <div style={{ minHeight: "100vh", background: "linear-gradient(135deg,#1a0533 0%,#0d1b2a 50%,#1a0533 100%)", fontFamily: "'Hiragino Kaku Gothic ProN','Meiryo',sans-serif", color: "#f0e6ff", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px" }}>
        <div style={{ maxWidth: "380px", width: "100%" }}>
          <div style={{ textAlign: "center", marginBottom: "32px" }}>
            <div style={{ background: "linear-gradient(135deg,#c84bff,#ff4b8b)", borderRadius: "20px", width: "64px", height: "64px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "32px", margin: "0 auto 16px" }}>💘</div>
            <div style={{ fontSize: "26px", fontWeight: "800", letterSpacing: "0.05em" }}>Koi Assistant</div>
            <div style={{ fontSize: "12px", color: "rgba(200,100,255,0.7)", marginTop: "4px" }}>マッチングアプリ サポート</div>
          </div>

          {authDone ? (
            <GlassCard>
              <div style={{ textAlign: "center", padding: "16px" }}>
                <div style={{ fontSize: "32px", marginBottom: "12px" }}>📧</div>
                <div style={{ fontSize: "15px", fontWeight: "700", marginBottom: "8px" }}>確認メールを送信しました</div>
                <div style={{ fontSize: "12px", color: "rgba(240,230,255,0.5)", lineHeight: "1.6" }}>{authEmail} に届いたリンクをクリックして、ログインしてください。</div>
                <GlassButton onClick={() => { setAuthDone(false); setAuthMode("login"); }} color="#c84bff" style={{ marginTop: "16px", width: "100%" }}>ログインへ →</GlassButton>
              </div>
            </GlassCard>
          ) : (
            <GlassCard>
              <div style={{ display: "flex", marginBottom: "20px", background: "rgba(0,0,0,0.2)", borderRadius: "10px", padding: "4px" }}>
                {[["login","ログイン"],["register","新規登録"]].map(([m, label]) => (
                  <button key={m} onClick={() => { setAuthMode(m); setAuthError(""); }} style={{ flex: 1, padding: "8px", background: authMode === m ? "rgba(200,75,255,0.3)" : "transparent", border: "none", borderRadius: "8px", color: authMode === m ? "#f0e6ff" : "rgba(240,230,255,0.4)", fontSize: "13px", fontWeight: authMode === m ? "700" : "400", cursor: "pointer", fontFamily: "inherit" }}>{label}</button>
                ))}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <div><Label>メールアドレス</Label><Input value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="your@email.com" type="email" /></div>
                <div><Label>パスワード（8文字以上）</Label><Input value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} placeholder="••••••••" type="password" onKeyDown={(e) => e.key === "Enter" && handleAuth()} /></div>
                {authError && <div style={{ fontSize: "12px", color: "#ff6b6b", background: "rgba(255,75,75,0.1)", padding: "8px 12px", borderRadius: "8px" }}>{authError}</div>}
                <GlassButton onClick={handleAuth} color="#c84bff" disabled={authLoading || !authEmail || !authPassword} style={{ width: "100%", padding: "13px", fontSize: "14px", marginTop: "4px" }}>
                  {authLoading ? "処理中..." : authMode === "login" ? "ログイン →" : "アカウント作成 →"}
                </GlassButton>
              </div>
            </GlassCard>
          )}
        </div>
      </div>
    );
  }

  // ════ APIキーモーダル ══════════════════════════
  const ApiKeyModal = () => (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100, padding: "24px" }}>
      <GlassCard style={{ maxWidth: "380px", width: "100%", borderColor: "rgba(200,75,255,0.3)" }}>
        <div style={{ fontSize: "15px", fontWeight: "700", marginBottom: "8px", color: "#f0e6ff" }}>🔑 Anthropic APIキー設定</div>
        <div style={{ fontSize: "12px", color: "rgba(240,230,255,0.75)", marginBottom: "16px", lineHeight: "1.8" }}>
          キーはこのブラウザにのみ保存されます。<br />
          <a href="https://console.anthropic.com" target="_blank" rel="noreferrer" style={{ color: "rgba(200,100,255,0.7)" }}>console.anthropic.com</a> から取得できます。<br />
          取得方法の詳細は<a href="/guide.html" target="_blank" rel="noreferrer" style={{ color: "rgba(200,100,255,0.7)" }}>こちら</a>
        </div>
        <Input value={apiKeyInput} onChange={(e) => setApiKeyInput(e.target.value)} placeholder="sk-ant-..." type="password" onKeyDown={(e) => e.key === "Enter" && verifyAndSaveKey()} />
        {apiKeyError && <div style={{ fontSize: "11px", color: "#ff6b6b", marginTop: "6px" }}>{apiKeyError}</div>}
        <div style={{ display: "flex", gap: "8px", marginTop: "12px" }}>
          <GlassButton onClick={verifyAndSaveKey} color="#c84bff" disabled={apiKeyVerifying || !apiKeyInput.trim()} style={{ flex: 1, color: "#f0e6ff", fontWeight: "700" }}>{apiKeyVerifying ? "確認中..." : "保存"}</GlassButton>
          {apiKey && <GlassButton onClick={() => setShowApiKeyModal(false)} color="#666" style={{ flex: 1 }}>キャンセル</GlassButton>}
        </div>
      </GlassCard>
    </div>
  );

  if (!apiKey) return <ApiKeyModal />;

  // ════ メインアプリ ═════════════════════════════
  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(135deg,#1a0533 0%,#0d1b2a 50%,#1a0533 100%)", fontFamily: "'Hiragino Kaku Gothic ProN','Meiryo',sans-serif", color: "#f0e6ff" }}>
      {showApiKeyModal && <ApiKeyModal />}

      {/* Header */}
      <div style={{ background: "rgba(255,255,255,0.05)", backdropFilter: "blur(20px)", borderBottom: "1px solid rgba(200,100,255,0.2)", padding: "12px 16px", display: "flex", alignItems: "center", gap: "10px" }}>
        <div style={{ background: "linear-gradient(135deg,#c84bff,#ff4b8b)", borderRadius: "10px", width: "32px", height: "32px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "16px" }}>💘</div>
        <div style={{ flex: 1, fontSize: "16px", fontWeight: "700" }}>Koi Assistant</div>
        <div style={{ fontSize: "11px", color: "rgba(200,100,255,0.6)", maxWidth: "120px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{session.user.email}</div>
        <button onClick={() => setShowApiKeyModal(true)} title="APIキー変更" style={{ background: "rgba(200,75,255,0.1)", border: "1px solid rgba(200,75,255,0.2)", borderRadius: "6px", color: "rgba(240,230,255,0.5)", fontSize: "11px", padding: "5px 8px", cursor: "pointer", fontFamily: "inherit" }}>🔑</button>
        <button onClick={logout} style={{ background: "rgba(255,75,75,0.1)", border: "1px solid rgba(255,75,75,0.2)", borderRadius: "6px", color: "rgba(255,150,150,0.7)", fontSize: "11px", padding: "5px 8px", cursor: "pointer", fontFamily: "inherit" }}>ログアウト</button>
      </div>

      {/* Nav */}
      <div style={{ display: "flex", background: "rgba(0,0,0,0.3)", borderBottom: "1px solid rgba(200,100,255,0.1)" }}>
        {PAGES.map((p, i) => (
          <button key={i} onClick={() => setPage(i)} style={{ flex: 1, padding: "11px 6px", background: page === i ? "linear-gradient(135deg,rgba(200,75,255,0.3),rgba(255,75,139,0.3))" : "transparent", border: "none", borderBottom: page === i ? "2px solid #c84bff" : "2px solid transparent", color: page === i ? "#f0e6ff" : "rgba(240,230,255,0.45)", fontSize: "11px", fontWeight: page === i ? "700" : "400", cursor: "pointer", whiteSpace: "nowrap", fontFamily: "inherit" }}>
            {["👤","➕","👥","💬"][i]} {p}
          </button>
        ))}
      </div>

      <div style={{ maxWidth: "100%", margin: "0 auto", padding: "0 20px" }}>

        {/* ── Page 1: 自分のプロフィール ── */}
        {page === 0 && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              {editingProfile ? (
                <div style={{ display: "flex", gap: "8px" }}>
                  <GlassButton onClick={async () => { setMyProfile(profileDraft); setEditingProfile(false); await saveProfile(profileDraft); }} color="#22c55e">保存</GlassButton>
                  <GlassButton onClick={() => { setProfileDraft(myProfile); setEditingProfile(false); }} color="#666">キャンセル</GlassButton>
                </div>
              ) : (
                <GlassButton onClick={() => { setProfileDraft(myProfile); setEditingProfile(true); }} color="#c84bff">✏️ 編集</GlassButton>
              )}
              <h2 style={{ margin: 0, fontSize: "16px" }}>自分のプロフィール</h2>
            </div>
            <GlassCard>
              {editingProfile ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  {[["名前","name"],["年齢","age"],["職業","job"],["趣味","hobby"],["性格","personality"],["理想の相手","lookingFor"]].map(([label, key]) => (
                    <div key={key}><Label>{label}</Label><Input value={profileDraft[key]} onChange={(e) => setProfileDraft({ ...profileDraft, [key]: e.target.value })} placeholder={label} /></div>
                  ))}
                  <div><Label>自己紹介文</Label><Textarea value={profileDraft.selfIntro} onChange={(e) => setProfileDraft({ ...profileDraft, selfIntro: e.target.value })} rows={4} placeholder="自己紹介文..." /></div>
                </div>
              ) : (
                <div>
                  {myProfile.name ? (
                    <>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                        {[["名前",myProfile.name],["年齢",myProfile.age],["職業",myProfile.job],["趣味",myProfile.hobby],["性格",myProfile.personality],["理想",myProfile.lookingFor]].map(([k,v]) => v && (
                          <div key={k} style={{ background: "rgba(200,75,255,0.1)", borderRadius: "10px", padding: "10px" }}>
                            <div style={{ fontSize: "10px", color: "rgba(200,100,255,0.7)", marginBottom: "2px" }}>{k}</div>
                            <div style={{ fontSize: "13px" }}>{v}</div>
                          </div>
                        ))}
                      </div>
                      {myProfile.selfIntro && <div style={{ background: "rgba(200,75,255,0.1)", borderRadius: "10px", padding: "12px", marginTop: "10px" }}><div style={{ fontSize: "10px", color: "rgba(200,100,255,0.7)", marginBottom: "4px" }}>自己紹介</div><div style={{ fontSize: "13px", lineHeight: "1.6" }}>{myProfile.selfIntro}</div></div>}
                    </>
                  ) : (
                    <div style={{ textAlign: "center", padding: "30px", color: "rgba(240,230,255,0.4)" }}>✏️ 編集ボタンからプロフィールを入力してください</div>
                  )}
                </div>
              )}
            </GlassCard>
            {myProfile.name && (
              <div style={{ marginTop: "16px" }}>
                <GlassButton onClick={analyzeMyProfile} color="#ff4b8b" disabled={analyzingProfile} style={{ width: "100%" }}>
                  {analyzingProfile ? "✨ AI分析中..." : "✨ AIによるプロフィール分析"}
                </GlassButton>
                {aiProfileAnalysis && (
                  <GlassCard style={{ marginTop: "12px" }}>
                    <div style={{ fontSize: "11px", color: "rgba(200,100,255,0.7)", marginBottom: "8px" }}>🤖 AI分析結果</div>
                    <div style={{ fontSize: "13px", lineHeight: "1.7", whiteSpace: "pre-wrap" }}>{aiProfileAnalysis}</div>
                  </GlassCard>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── Page 2: 相手を追加 ── */}
        {page === 1 && (
          <div>
            <h2 style={{ marginBottom: "20px", fontSize: "16px", textAlign: "center" }}>相手のプロフィール入力</h2>
            <GlassCard>
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                {[["名前","name"],["年齢","age"],["職業","job"],["趣味","hobby"],["性格","personality"],["求める相手","lookingFor"]].map(([label, key]) => (
                  <div key={key}><Label>{label}</Label><Input value={newPartner[key]} onChange={(e) => setNewPartner({ ...newPartner, [key]: e.target.value })} placeholder={label} /></div>
                ))}
                <div><Label>自己紹介文</Label><Textarea value={newPartner.selfIntro} onChange={(e) => setNewPartner({ ...newPartner, selfIntro: e.target.value })} rows={4} placeholder="相手の自己紹介文..." /></div>
                <GlassButton onClick={addPartner} color="#c84bff" style={{ width: "100%", marginTop: "8px" }}>➕ 追加する</GlassButton>
              </div>
            </GlassCard>
          </div>
        )}

        {/* ── Page 3: 相手一覧 ── */}
        {page === 2 && (
          <div>
            <h2 style={{ marginBottom: "20px", fontSize: "16px", textAlign: "center" }}>相手一覧</h2>
            {partners.length === 0 ? (
              <GlassCard><div style={{ textAlign: "center", padding: "30px", color: "rgba(240,230,255,0.4)" }}>まだ相手が登録されていません</div></GlassCard>
            ) : partners.map((p) => (
              <GlassCard key={p.id} style={{ marginBottom: "16px" }}>
                {editingPartnerId === p.id ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ fontSize: "13px", fontWeight: "700" }}>✏️ 編集中</div>
                      <div style={{ display: "flex", gap: "6px" }}>
                        <GlassButton onClick={async () => { setPartners((prev) => prev.map((pp) => pp.id === p.id ? { ...pp, ...partnerDraft } : pp)); await updatePartner(p.id, partnerDraft); setEditingPartnerId(null); }} color="#22c55e" style={{ fontSize: "11px", padding: "6px 12px" }}>保存</GlassButton>
                        <GlassButton onClick={() => setEditingPartnerId(null)} color="#666" style={{ fontSize: "11px", padding: "6px 12px" }}>キャンセル</GlassButton>
                      </div>
                    </div>
                    {[["名前","name"],["年齢","age"],["職業","job"],["趣味","hobby"],["性格","personality"],["求める相手","lookingFor"]].map(([label, key]) => (
                      <div key={key}><Label>{label}</Label><Input value={partnerDraft[key] || ""} onChange={(e) => setPartnerDraft({ ...partnerDraft, [key]: e.target.value })} placeholder={label} /></div>
                    ))}
                    <div><Label>自己紹介文</Label><Textarea value={partnerDraft.selfIntro || ""} onChange={(e) => setPartnerDraft({ ...partnerDraft, selfIntro: e.target.value })} rows={3} placeholder="自己紹介文..." /></div>
                  </div>
                ) : (
                  <>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "12px" }}>
                      <div>
                        <div style={{ fontSize: "18px", fontWeight: "700" }}>{p.name}</div>
                        <div style={{ fontSize: "12px", color: "rgba(200,100,255,0.7)" }}>{p.age}歳 / {p.job}</div>
                      </div>
                      <div style={{ display: "flex", gap: "6px" }}>
                        <GlassButton onClick={() => { setEditingPartnerId(p.id); setPartnerDraft({ ...p }); }} color="#f59e0b" style={{ fontSize: "11px", padding: "6px 10px" }}>✏️</GlassButton>
                        <GlassButton onClick={() => { setSelectedPartner(p.id); setPage(3); }} color="#ff4b8b" style={{ fontSize: "11px", padding: "6px 10px" }}>💬</GlassButton>
                        <GlassButton onClick={() => analyzePartner(p)} color="#c84bff" style={{ fontSize: "11px", padding: "6px 10px" }} disabled={analyzingPartner === p.id}>{analyzingPartner === p.id ? "..." : "🔍"}</GlassButton>
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", marginBottom: "10px" }}>
                      {[["趣味",p.hobby],["性格",p.personality]].map(([k,v]) => v && (
                        <div key={k} style={{ background: "rgba(200,75,255,0.08)", borderRadius: "8px", padding: "6px 10px" }}>
                          <div style={{ fontSize: "9px", color: "rgba(200,100,255,0.6)" }}>{k}</div>
                          <div style={{ fontSize: "12px" }}>{v}</div>
                        </div>
                      ))}
                    </div>
                    {p.history?.length > 0 && (
                      <div style={{ background: "rgba(255,75,139,0.08)", borderRadius: "10px", padding: "10px", marginBottom: "8px" }}>
                        <div style={{ fontSize: "10px", color: "rgba(255,75,139,0.7)", marginBottom: "4px" }}>📨 メッセージサマリ ({p.history.length}件)</div>
                        <div style={{ fontSize: "12px", lineHeight: "1.6" }}>{p.summary}</div>
                      </div>
                    )}
                    {p.analysis && (
                      <div style={{ background: "rgba(200,75,255,0.08)", borderRadius: "10px", padding: "10px" }}>
                        <div style={{ fontSize: "10px", color: "rgba(200,100,255,0.7)", marginBottom: "4px" }}>🤖 AI人物分析</div>
                        <div style={{ fontSize: "12px", lineHeight: "1.7", whiteSpace: "pre-wrap" }}>{p.analysis}</div>
                      </div>
                    )}
                  </>
                )}
              </GlassCard>
            ))}
          </div>
        )}

        {/* ── Page 4: メッセージ ── */}
        {page === 3 && (
          <div>
            <h2 style={{ marginBottom: "20px", fontSize: "16px", textAlign: "center" }}>メッセージ提案</h2>
            <GlassCard style={{ marginBottom: "16px" }}>
              <Label>相手を選択</Label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "8px" }}>
                {partners.length === 0 ? (
                  <div style={{ color: "rgba(240,230,255,0.4)", fontSize: "13px" }}>相手を追加してください</div>
                ) : partners.map((p) => (
                  <button key={p.id} onClick={() => setSelectedPartner(p.id)} style={{ padding: "8px 14px", borderRadius: "20px", border: "1px solid", borderColor: selectedPartner === p.id ? "#c84bff" : "rgba(200,75,255,0.3)", background: selectedPartner === p.id ? "linear-gradient(135deg,rgba(200,75,255,0.3),rgba(255,75,139,0.3))" : "rgba(200,75,255,0.05)", color: "#f0e6ff", cursor: "pointer", fontSize: "13px", fontWeight: selectedPartner === p.id ? "700" : "400", fontFamily: "inherit" }}>{p.name}</button>
                ))}
              </div>
            </GlassCard>

            {selectedPartner && (
              <>
                <GlassCard style={{ marginBottom: "16px" }}>
                  <Label>相手からのメッセージ</Label>
                  <Textarea value={incomingMsg} onChange={(e) => setIncomingMsg(e.target.value)} placeholder="相手から受け取ったメッセージを入力..." rows={3} />
                </GlassCard>
                <GlassCard style={{ marginBottom: "16px" }}>
                  <Label>メッセージのトーン</Label>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "8px" }}>
                    {TONES.map((t) => (
                      <button key={t} onClick={() => setMsgTone(t)} style={{ padding: "6px 12px", borderRadius: "16px", border: "1px solid", borderColor: msgTone === t ? "#ff4b8b" : "rgba(255,75,139,0.3)", background: msgTone === t ? "rgba(255,75,139,0.25)" : "rgba(255,75,139,0.05)", color: "#f0e6ff", cursor: "pointer", fontSize: "12px", fontFamily: "inherit" }}>{t}</button>
                    ))}
                  </div>
                </GlassCard>
                <GlassCard style={{ marginBottom: "16px" }}>
                  <Label>📝 オーダー（任意）</Label>
                  <div style={{ fontSize: "11px", color: "rgba(240,230,255,0.4)", marginBottom: "8px" }}>例：質問で終わらせて　／　草津温泉の話を織り込んで　／　短めにして</div>
                  <Textarea value={msgOrder} onChange={(e) => setMsgOrder(e.target.value)} placeholder="メッセージ作成への注文を自由に入力..." rows={2} />
                </GlassCard>
                <GlassButton onClick={generateMessages} color="#ff4b8b" disabled={generating || !incomingMsg} style={{ width: "100%", marginBottom: "16px", padding: "14px" }}>
                  {generating ? "✨ メッセージ生成中..." : "✨ メッセージを3つ提案"}
                </GlassButton>
                {suggestions.map((msg, i) => (
                  <GlassCard key={i} style={{ marginBottom: "12px", borderColor: "rgba(255,75,139,0.2)" }}>
                    <div style={{ fontSize: "11px", color: "rgba(255,75,139,0.7)", marginBottom: "8px" }}>候補 {i + 1}</div>
                    <div style={{ fontSize: "14px", lineHeight: "1.7", marginBottom: "12px" }}>{msg}</div>
                    <GlassButton onClick={() => copyAndSave(msg, i)} color={copiedIdx === i ? "#22c55e" : "#c84bff"} style={{ fontSize: "12px", padding: "8px 16px" }}>
                      {copiedIdx === i ? "✅ コピー & 保存済み" : "📋 コピー & 保存"}
                    </GlassButton>
                  </GlassCard>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── 共通コンポーネント ───────────────────────
function GlassCard({ children, style = {} }) {
  return <div style={{ background: "rgba(255,255,255,0.05)", backdropFilter: "blur(10px)", border: "1px solid rgba(200,75,255,0.15)", borderRadius: "16px", padding: "16px", ...style }}>{children}</div>;
}
function GlassButton({ children, onClick, color = "#c84bff", disabled = false, style = {} }) {
  return <button onClick={onClick} disabled={disabled} style={{ background: disabled ? "rgba(100,100,100,0.2)" : `linear-gradient(135deg,${color}33,${color}22)`, border: `1px solid ${disabled ? "rgba(100,100,100,0.3)" : color+"66"}`, color: disabled ? "rgba(240,230,255,0.4)" : "#f0e6ff", borderRadius: "10px", padding: "10px 18px", cursor: disabled ? "not-allowed" : "pointer", fontSize: "13px", fontWeight: "600", transition: "all 0.2s", fontFamily: "inherit", ...style }}>{children}</button>;
}
function Label({ children }) {
  return <div style={{ fontSize: "11px", color: "rgba(200,100,255,0.8)", marginBottom: "4px", fontWeight: "600", letterSpacing: "0.05em" }}>{children}</div>;
}
function Input({ value, onChange, placeholder, type = "text", onKeyDown }) {
  return <input value={value} onChange={onChange} placeholder={placeholder} type={type} onKeyDown={onKeyDown} style={{ width: "100%", background: "rgba(200,75,255,0.08)", border: "1px solid rgba(200,75,255,0.2)", borderRadius: "8px", padding: "10px 12px", color: "#f0e6ff", fontSize: "13px", outline: "none", boxSizing: "border-box", fontFamily: "inherit" }} />;
}
function Textarea({ value, onChange, placeholder, rows = 3 }) {
  return <textarea value={value} onChange={onChange} placeholder={placeholder} rows={rows} style={{ width: "100%", background: "rgba(200,75,255,0.08)", border: "1px solid rgba(200,75,255,0.2)", borderRadius: "8px", padding: "10px 12px", color: "#f0e6ff", fontSize: "13px", outline: "none", resize: "vertical", boxSizing: "border-box", fontFamily: "inherit" }} />;
}
