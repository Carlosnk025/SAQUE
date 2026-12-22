const http = require('http');

// Endereço base da API (aba "Começando" da documentação).
// Já preenchido; a variável VULCANO_BASE_URL é opcional.
const BASE = (process.env.VULCANO_BASE_URL || 'https://api.vulcanopayments.com/v1').replace(/\/+$/, '');
const PORT = process.env.PORT || 3000;
const TIPOS = ['cpf', 'cnpj', 'email', 'phone', 'random'];

const PAGE = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Meu saque Pix</title>
<style>
body{font-family:system-ui,sans-serif;background:#f6f3f3;margin:0;padding:16px;color:#2a1216}
main{max-width:420px;margin:auto}
section{background:#fff;border-radius:14px;padding:16px;margin-bottom:12px}
h2{font-size:17px;margin:0 0 8px}
label{display:block;margin-top:10px;font-size:14px}
input,select,button{box-sizing:border-box;width:100%;font-size:16px;padding:12px;margin-top:4px;border-radius:10px;border:1px solid #ccc}
button{background:#6b1a2a;color:#fff;border:0;margin-top:16px}
button:disabled{opacity:.5}
#msg{white-space:pre-line}
</style></head><body><main>
<form id="f" autocomplete="off">
<section><h2>Chave API</h2>
<input id="api" type="password" placeholder="vk_live_... ou vk_test_..." required></section>
<section><h2>Saque</h2>
<label>Tipo da chave Pix<select id="type">
<option value="cpf">CPF</option><option value="cnpj">CNPJ</option><option value="email">E-mail</option>
<option value="phone">Telefone</option><option value="random">Aleatória</option></select></label>
<label>Chave Pix (igual à salva na Carteira)<input id="pix" required></label>
<label>Valor em reais<input id="val" inputmode="decimal" placeholder="15,00" required></label>
<button id="btn">Confirmar saque</button></section>
</form>
<p id="msg" role="status"></p>
</main>
<script>
const $ = id => document.getElementById(id);
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
let pending = null;
$('f').onsubmit = async e => {
  e.preventDefault();
  const v = $('val').value.trim();
  if (!/^(\\d+|\\d{1,3}(\\.\\d{3})+)(,\\d{1,2})?$/.test(v)) return $('msg').textContent = 'Valor inválido. Exemplo: 15,00';
  const amount = Math.round(Number(v.replace(/\\./g, '').replace(',', '.')) * 100);
  const data = { amount, pix_key: $('pix').value.trim(), pix_key_type: $('type').value };
  if (!confirm('Sacar ' + brl(amount) + ' para ' + data.pix_key + '?\\nA taxa é descontada desse valor.')) return;
  const sig = JSON.stringify(data);
  // repetir o mesmo pedido usa o mesmo identificador, para não pagar duas vezes
  if (!pending || pending.sig !== sig) pending = { sig, id: crypto.randomUUID() };
  $('btn').disabled = true;
  $('msg').textContent = 'Enviando...';
  try {
    const r = await fetch('/saque', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': $('api').value.trim(), 'Idempotency-Key': pending.id },
      body: sig });
    const j = await r.json();
    if (r.ok) {
      pending = null;
      $('msg').textContent = 'Saque pedido (em processamento).\\nSaiu do saldo: ' + brl(j.amount) +
        '\\nTaxa: ' + brl(j.fee) + '\\nVai chegar: ' + brl(j.net) + '\\nConfira no painel se foi pago.';
    } else {
      $('msg').textContent = 'Erro ' + r.status + ': ' + j.message;
    }
  } catch {
    $('msg').textContent = 'Sem resposta. Confira no painel ANTES de tentar de novo.';
  }
  $('btn').disabled = false;
};
</script></body></html>`;

const ERROS = {
  pix_key_not_registered: 'Salve essa chave Pix no painel (Carteira) e tente de novo.',
  invalid_pix_key: 'A chave Pix não bate com o tipo escolhido.',
  pix_key_rejected: 'Chave Pix recusada. Use outra ou fale com o suporte.',
  pix_key_blocked: 'Chave Pix bloqueada pelo antifraude.',
  amount_too_low: 'Valor abaixo do mínimo.',
  amount_too_high: 'Valor acima do máximo.',
  insufficient_funds: 'Saldo insuficiente.',
  too_many_open_withdrawals: 'Já há 3 saques em andamento. Espere um terminar.',
  daily_withdrawal_limit: 'Limite de 50 saques em 24h. Use o painel.',
  account_blocked: 'Conta bloqueada.',
  demo_account: 'Conta de demonstração não saca.',
  security_check_required: 'Faça o saque pelo painel (Carteira) e envie a verificação.',
  withdrawal_unavailable: 'Saque indisponível. Nada foi debitado.',
  antifraud_unavailable: 'Antifraude falhou. Tente em instantes.'
};

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' });
    return res.end(PAGE);
  }
  if (req.method !== 'POST' || req.url !== '/saque') return json(res, 404, { message: 'Não encontrado' });

  let raw = '';
  req.on('data', d => { raw += d; if (raw.length > 2000) req.destroy(); });
  req.on('end', async () => {
    const apiKey = req.headers['x-api-key'];
    const idem = req.headers['idempotency-key'];
    let b;
    try { b = JSON.parse(raw); } catch { return json(res, 400, { message: 'Pedido inválido.' }); }
    if (!BASE) return json(res, 500, { message: 'Falta configurar VULCANO_BASE_URL.' });
    if (!apiKey || !idem || !b || !Number.isInteger(b.amount) || b.amount <= 0 ||
        !b.pix_key || !TIPOS.includes(b.pix_key_type))
      return json(res, 400, { message: 'Preencha todos os campos.' });
    try {
      const r = await fetch(BASE + '/withdrawals', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': idem },
        body: JSON.stringify({ amount: b.amount, pix_key: b.pix_key, pix_key_type: b.pix_key_type })
      });
      const text = await r.text();
      let j = {};
      try { j = JSON.parse(text); } catch {}
      if (r.ok) return json(res, r.status, j);
      const code = (j.error && j.error.code) || j.code || j.error;
      const message = ERROS[code] || (r.status === 401 ? 'Chave API inválida.' : 'A gateway recusou: ' + (typeof code === 'string' ? code : r.status));
      return json(res, r.status, { message });
    } catch {
      return json(res, 502, { message: 'Sem resposta da gateway. Confira no painel antes de repetir.' });
    }
  });
}).listen(PORT, () => console.log('Rodando na porta ' + PORT));
