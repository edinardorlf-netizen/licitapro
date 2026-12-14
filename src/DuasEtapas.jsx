/* Verificação em duas etapas da Auraxis (Fase 1, 14/12/2026, pedido do dono).
   Quem é administrador Auraxis só entra no painel depois de digitar o código do aplicativo autenticador
   (Google Authenticator, Microsoft Authenticator…). No banco, is_auraxis() exige essa verificação (aal2). */
import React, { useState, useEffect } from "react";
import { sb, errMsg } from "./util.js";

export default function DuasEtapas({ email, onFeito, onVoltar }) {
  const [fase, setFase] = useState("carregando"); // carregando | cadastrar | codigo
  const [fator, setFator] = useState(null);
  const [qr, setQr] = useState("");
  const [segredo, setSegredo] = useState("");
  const [cod, setCod] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const { data, error } = await sb.auth.mfa.listFactors();
      if (error) return setErr(errMsg(error));
      const ok = (data.totp || []).find((f) => f.status === "verified");
      if (ok) { setFator(ok.id); setFase("codigo"); return; }
      // Cadastro que ficou pela metade: apaga e começa de novo
      for (const f of (data.all || []).filter((x) => x.status !== "verified")) await sb.auth.mfa.unenroll({ factorId: f.id });
      const r = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `Auraxis ${new Date().toISOString().slice(0, 16)}` });
      if (r.error) return setErr(errMsg(r.error));
      setFator(r.data.id); setQr(r.data.totp.qr_code); setSegredo(r.data.totp.secret); setFase("cadastrar");
    })();
  }, []);

  const verificar = async (e) => {
    e.preventDefault();
    const c = cod.replace(/\D/g, "");
    if (c.length !== 6) return setErr("Digite os 6 números que aparecem no aplicativo.");
    setBusy(true); setErr("");
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: fator, code: c });
    setBusy(false);
    if (error) { setCod(""); return setErr(/invalid|expired|code/i.test(error.message) ? "Código errado ou vencido. Digite o código que está aparecendo agora no aplicativo." : errMsg(error)); }
    onFeito();
  };

  return (
    <div className="auth" style={{ paddingInline: 16 }}>
      <form className="card form" onSubmit={verificar} noValidate style={{ maxWidth: 440 }}>
        <b style={{ fontSize: 17 }}>Verificação em duas etapas</b>
        <p className="hint" style={{ margin: 0 }}>Administrador Auraxis · {email}</p>
        {fase === "carregando" && !err && <p className="hint">Preparando…</p>}
        {fase === "cadastrar" && (
          <>
            <p style={{ margin: 0 }}>Para proteger os dados dos clientes, o painel Auraxis pede um código do celular a cada entrada. Faça uma vez:</p>
            <ol className="steps" style={{ fontSize: 13 }}>
              <li>Instale no celular um aplicativo autenticador: <b>Google Authenticator</b> ou <b>Microsoft Authenticator</b>.</li>
              <li>No aplicativo, toque em <b>+</b> e leia este QR code:</li>
            </ol>
            {qr && <img src={qr} alt="QR code para o aplicativo autenticador" style={{ width: 200, height: 200, alignSelf: "center", background: "#fff", padding: 8, borderRadius: 8, border: "1px solid var(--line)" }} />}
            <p className="hint" style={{ margin: 0 }}>Não consegue ler? Digite esta chave no aplicativo: <code style={{ wordBreak: "break-all", userSelect: "all" }}>{segredo}</code></p>
            <p style={{ margin: 0 }}>3. Digite abaixo o código de 6 números que aparecer.</p>
          </>
        )}
        {fase === "codigo" && <p style={{ margin: 0 }}>Abra o aplicativo autenticador do celular e digite o código de 6 números da Auraxis.</p>}
        {fase !== "carregando" && (
          <div className="field"><label htmlFor="dois-cod">Código</label>
            <input id="dois-cod" className="input num" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus value={cod} onChange={(e) => setCod(e.target.value)} style={{ fontSize: 20, letterSpacing: 4 }} /></div>
        )}
        {err && <p className="err">{err}</p>}
        {fase !== "carregando" && <button className="btn block" disabled={busy}>{busy ? "Conferindo…" : "Entrar no painel"}</button>}
        <p className="hint" style={{ margin: 0 }}>Perdeu o celular? Outro Dono da Auraxis zera a sua verificação no painel e você cadastra de novo.</p>
        <div className="row-inline">
          {onVoltar && <button type="button" className="btn ghost sm" onClick={onVoltar}>Voltar ao LicitaPro</button>}
          <button type="button" className="btn ghost sm" onClick={() => sb.auth.signOut()}>Sair</button>
        </div>
      </form>
    </div>
  );
}
