import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { ErroConfig, formatarCentavos, lerArquivoEnv, montarConfig } from './config.js';
import { baixar, emitir, entrar, ErroIncerto, ErroPortal, preencher } from './portal.js';
import { abrirRegistro, idDaNota } from './registro.js';

const USO = `Uso:
  npm run checar    confere o .env sem abrir o navegador
  npm run revisar   preenche e para antes de emitir
  npm run emitir    preenche e emite

Opções (depois de --):
  --env arquivo.env   usa os dados desse arquivo por cima do .env
  --repetir           permite emitir uma nota igual a outra já emitida`;

async function abrirNavegador(config) {
  const opcoes = { headless: config.semJanela, locale: 'pt-BR', viewport: { width: 1280, height: 900 } };
  const guardarSessao = config.login.modo === 'govbr';
  for (const channel of ['chrome', 'msedge']) {
    try {
      if (guardarSessao) {
        const contexto = await chromium.launchPersistentContext(join('.perfil', config.ambiente), { ...opcoes, channel });
        return { contexto, fechar: () => contexto.close() };
      }
      const navegador = await chromium.launch({ headless: opcoes.headless, channel });
      return { contexto: await navegador.newContext(opcoes), fechar: () => navegador.close() };
    } catch (e) {
      if (!/not found|is not installed/i.test(e.message)) throw e;
    }
  }
  throw new ErroConfig('Não achei o Chrome nem o Edge instalado.');
}

async function esperarFechar(page, config) {
  if (config.semJanela || page.isClosed()) return;
  console.log('A janela ficou aberta. Feche-a para terminar.');
  await page.waitForEvent('close', { timeout: 0 }).catch(() => {});
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { env: { type: 'string' }, repetir: { type: 'boolean', default: false } },
  });
  const [comando] = positionals;
  if (!['checar', 'revisar', 'emitir'].includes(comando)) {
    console.log(USO);
    process.exitCode = 1;
    return;
  }

  const env = lerArquivoEnv('.env');
  // Campo vazio no segundo arquivo não apaga o do .env.
  const extra = values.env ? lerArquivoEnv(values.env) : {};
  const config = montarConfig({ ...env, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== '')) });
  const { nota, tomador } = config;
  console.log(`Ambiente: ${config.ambiente === 'producao' ? 'PRODUÇÃO (nota de verdade)' : 'teste (sem valor fiscal)'}`);
  console.log(`Nota: R$ ${formatarCentavos(nota.centavos)} para ${tomador.documento}, ${nota.competencia}, ${nota.municipio}, ${nota.codigo}`);
  console.log(`Descrição: ${nota.descricao}`);
  if (comando === 'checar') return console.log('O .env está certo.');

  const registro = abrirRegistro(join('notas', 'registro.json'));
  const id = idDaNota(config);
  const anterior = registro.buscar(id);
  if (comando === 'emitir' && anterior && !values.repetir) {
    throw new ErroConfig(
      anterior.situacao === 'emitida'
        ? `Essa nota já foi emitida (chave ${anterior.chave}). Para emitir outra igual: npm run emitir -- --repetir`
        : 'Uma tentativa anterior dessa nota ficou sem confirmação. Veja no portal se ela existe. Se não existir: npm run emitir -- --repetir',
    );
  }

  const pasta = join('notas', `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${id.slice(0, 6)}`);
  mkdirSync(pasta, { recursive: true });
  const { contexto, fechar } = await abrirNavegador(config);
  const page = contexto.pages()[0] ?? (await contexto.newPage());
  const foto = (nome) => page.screenshot({ path: join(pasta, nome), fullPage: true }).catch(() => {});
  let aguardar = false;
  try {
    console.log('Entrando no portal...');
    await entrar(page, config, console.log);
    const divergencias = await preencher(page, config, console.log);
    await foto('revisao.png');
    if (divergencias.length) throw new ErroPortal(`A revisão do portal não mostra: ${divergencias.join(', ')}. Não emiti.`);

    if (comando === 'revisar') {
      console.log(`Nota preenchida e NÃO emitida. Imagem da revisão: ${join(pasta, 'revisao.png')}`);
      aguardar = true;
    } else {
      // Gravado antes do clique: se a luz cair no meio, a próxima execução não emite de novo.
      registro.salvar(id, { situacao: 'incerta', pasta });
      const chave = await emitir(page);
      registro.salvar(id, { situacao: 'emitida', chave });
      await foto('emitida.png');
      console.log(`Nota emitida. Chave: ${chave}`);
      const arquivos = await baixar(page, config.url, chave, pasta);
      for (const a of arquivos) console.log(`Salvo: ${a}`);
      if (arquivos.length < 2) {
        console.log('O portal não liberou todos os arquivos (XML e PDF). Baixe o que faltou pela janela ou pelo site.');
        aguardar = true;
      }
    }
  } catch (e) {
    await foto('erro.png');
    process.exitCode = 1;
    console.error(`\n${e instanceof ErroPortal ? e.message : `Erro inesperado: ${e.message}`}`);
    if (e instanceof ErroIncerto) console.error('Confira no portal se a nota existe antes de tentar de novo.');
    console.error(`Imagem da tela: ${join(pasta, 'erro.png')}`);
    aguardar = true;
  }
  if (aguardar) await esperarFechar(page, config);
  await fechar().catch(() => {});
}

main().catch((e) => {
  console.error(e instanceof ErroConfig ? e.message : e);
  process.exitCode = 1;
});
