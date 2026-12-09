// Imitação do Emissor Nacional: mesmos ids e a mesma ordem de liberação dos campos.
import { createServer } from 'node:http';

export const CHAVE = '41069022212345678000195000000000000126120000000017';

// O portal usa jQuery com select2 e chosen; aqui fica só o que a automação toca.
const BASE = `
window.jQuery = (alvo) => {
  const el = typeof alvo === 'string' ? document.querySelector(alvo) : alvo;
  const api = {
    val(v) { el.value = v; return api; },
    trigger(t) { el.dispatchEvent(new Event(t)); return api; },
    select2() {
      document.querySelectorAll('.select2-container--open').forEach((x) => x.remove());
      const c = document.createElement('span');
      c.className = 'select2-container--open';
      c.innerHTML = '<input class="select2-search__field"><ul id="select2-' + el.id + '-results"></ul>';
      document.body.append(c);
      c.querySelector('input').oninput = (e) => setTimeout(() => {
        const achou = JSON.parse(el.dataset.opcoes).filter((o) => o.toLowerCase().includes(e.target.value.toLowerCase()));
        c.querySelector('ul').innerHTML = achou.map((o) => '<li class="select2-results__option">' + o + '</li>').join('');
        c.querySelectorAll('li').forEach((li) => { li.onclick = () => { el.add(new Option(li.textContent, li.textContent, true, true)); c.remove(); el.dispatchEvent(new Event('change')); }; });
      }, 50);
      return api;
    },
  };
  return api;
};
const $id = (i) => document.getElementById(i);
`;

const radio = (nome, valor, texto, extra = '') =>
  `<label>${texto}<input type="radio" style="display:none" name="${nome}" value="${valor}" ${extra}></label>`;

const html = (corpo, script = '') =>
  `<!doctype html><meta charset="utf-8"><body><script>${BASE}</script>${corpo}<footer>1.8.0.0</footer><script>${script}</script></body>`;

const telas = {
  '/Login': () => html(`<form method="post" action="/Login"><input id="Inscricao" name="Inscricao"><input id="Senha" name="Senha" type="password"><button type="submit">Entrar</button></form>`),
  '/LoginErrado': () => html(`<div class="alert-danger">Usuário e/ou senha inválidos</div>`),
  '/Dashboard': () => html('<h1>Início</h1>'),
  '/DPS/Pessoas': ({ cnpj }) => html(
    `<form method="post" action="/DPS/Servico">
      <input id="DataCompetencia" name="data">
      <input type="hidden" name="PreencherInfoIBSCBS" value="">
      <div id="ibs" hidden>${radio('PreencherInfoIBSCBS', '0', 'Não')}</div>
      <div id="papel" hidden>${radio('TipoEmitente', '1', 'Prestador')}</div>
      <input id="Prestador_Inscricao" readonly>
      ${radio('Tomador.LocalDomicilio', '1', 'Brasil', 'disabled')}
      <input id="Tomador_Inscricao" name="doc" disabled><button type="button" id="btn_Tomador_Inscricao_pesquisar">Buscar</button>
      <input id="Tomador_Nome"><input id="Tomador_Telefone"><input id="Tomador_Email" name="email">
      <button type="submit">Avançar</button></form>`,
    `$id('DataCompetencia').onblur = () => setTimeout(() => { $id('ibs').hidden = false; }, 100);
     document.querySelector('[type=radio][name=PreencherInfoIBSCBS]').onchange = () => { $id('papel').hidden = false; };
     document.querySelector('[name=TipoEmitente]').onchange = () => setTimeout(() => {
       $id('Prestador_Inscricao').value = '${cnpj}';
       document.querySelector('[name="Tomador.LocalDomicilio"]').disabled = false;
     }, 300);
     document.querySelector('[name="Tomador.LocalDomicilio"]').onchange = () => { $id('Tomador_Inscricao').disabled = false; };
     $id('btn_Tomador_Inscricao_pesquisar').onclick = () => setTimeout(() => { $id('Tomador_Nome').value = 'CLIENTE FICTICIO LTDA'; }, 200);`,
  ),
  '/DPS/Servico': () => html(
    `<form method="post" action="/DPS/Tributacao">
      <select id="LocalPrestacao_CodigoMunicipioPrestacao" name="municipio" data-opcoes='["Curitibanos/SC","Curitiba/PR"]'></select>
      <select id="ServicoPrestado_CodigoTributacaoNacional" name="codigo" disabled data-opcoes='["01.07.01 - Suporte técnico","01.07.02 - Outro"]'></select>
      ${radio('ServicoPrestado.HaExportacaoImunidadeNaoIncidencia', '0', 'Não')}
      <textarea id="ServicoPrestado_Descricao" name="descricao"></textarea><button type="submit">Avançar</button></form>`,
    `$id('LocalPrestacao_CodigoMunicipioPrestacao').addEventListener('change', () => setTimeout(() => { $id('ServicoPrestado_CodigoTributacaoNacional').disabled = false; }, 200));`,
  ),
  '/DPS/Tributacao': () => html(
    `<form method="post" action="/DPS/EmitirNFSe"><input id="Valores_ValorServico" name="valor">
      ${radio('ValorTributos.TipoValorTributos', '3', 'Não informar')}<button type="submit">Avançar</button></form>`,
    // Máscara de dinheiro: os dígitos entram pela direita, como centavos.
    `$id('Valores_ValorServico').oninput = (e) => {
       const d = e.target.value.replace(/\\D/g, '');
       e.target.value = d ? (Number(d) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
     };`,
  ),
  '/DPS/EmitirNFSe': ({ dados, mudarValor }) => html(
    `<p>${dados.doc?.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5')}</p><p>${dados.municipio}</p><p>${dados.codigo}</p><p>${dados.descricao}</p>
     <p>R$ ${mudarValor ?? dados.valor}</p><form method="post" action="/DPS/Emitida"><button id="btnProsseguir">Emitir NFS-e</button></form>`,
  ),
  '/DPS/Emitida': ({ semChave }) => html(semChave ? '<p>Processando</p>' : `<a href="/Notas/Visualizar/Index/${CHAVE}">Ver nota</a>`),
};

export async function abrirSimulado(opcoes = {}) {
  const estado = { cnpj: '12.345.678/0001-95', senha: 'senha-ficticia', dados: {}, emissoes: 0, ...opcoes };
  const servidor = createServer(async (req, res) => {
    let caminho = new URL(req.url, 'http://x').pathname;
    let corpo = '';
    for await (const parte of req) corpo += parte;
    const campos = Object.fromEntries(new URLSearchParams(corpo));
    if (req.method === 'POST' && caminho === '/Login') {
      const certo = campos.Senha === estado.senha;
      if (certo) return res.writeHead(302, { location: '/Dashboard' }).end();
      caminho = '/LoginErrado';
    }
    if (caminho === '/DPS/Emitida') estado.emissoes++;
    Object.assign(estado.dados, campos);
    if (caminho === `/Notas/Download/NFSe/${CHAVE}`) return res.end('<?xml version="1.0"?><NFSe/>');
    const tela = telas[caminho];
    res.writeHead(tela ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(tela?.(estado) ?? '<html>captcha</html>');
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  estado.url = `http://127.0.0.1:${servidor.address().port}`;
  estado.fechar = () => { servidor.closeAllConnections(); servidor.close(); };
  return estado;
}
