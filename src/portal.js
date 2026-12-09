// Telas do Emissor Nacional (conferido contra a versão 1.8.0.0).
// Fluxo: Pessoas -> Servico -> Tributacao -> EmitirNFSe (revisão).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatarCentavos, limparDocumento, paraCentavos } from './config.js';

export const VERSAO_CONHECIDA = '1.8.0.0';
export class ErroPortal extends Error {}
// O clique de emitir foi dado, mas não deu para confirmar o resultado.
export class ErroIncerto extends ErroPortal {}

const CINCO_MINUTOS = 5 * 60_000;

async function acomodar(page, ms = 500) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

async function mensagens(page) {
  const textos = await page
    .locator('.jconfirm-box, .field-validation-error, .validation-summary-errors, .alert-danger')
    .filter({ visible: true })
    .allInnerTexts();
  return [...new Set(textos.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

async function falharSeAviso(page, etapa) {
  const avisos = await mensagens(page);
  if (avisos.length) throw new ErroPortal(`${etapa}: o portal respondeu "${avisos.join(' | ')}"`);
}

// Trocar data ou IBS/CBS pode abrir "os demais dados serão perdidos". Nesse ponto nada foi preenchido.
async function confirmarTroca(page) {
  const caixa = page.locator('.jconfirm-box').filter({ hasText: /ao alterar|alterar a (data|op)/i }).first();
  if (!(await caixa.isVisible())) return;
  await caixa.getByRole('button', { name: /^\s*sim\s*$/i }).click();
  await acomodar(page);
}

// O input do rádio fica escondido; quem recebe o clique é o label em volta.
// type="radio" é necessário porque existe um input hidden com o mesmo name.
async function marcar(page, nome, valor, { opcional = false } = {}) {
  const radio = page.locator(`input[type="radio"][name="${nome}"][value="${valor}"]`).first();
  const rotulo = page.locator('label').filter({ has: radio }).first();
  if (!(await rotulo.isVisible())) {
    if (opcional) return false;
    throw new ErroPortal(`Não achei a opção ${nome}=${valor}. O portal pode ter mudado.`);
  }
  if (await radio.isChecked()) return true;
  if (opcional && !(await radio.isEnabled())) return false;
  await rotulo.click();
  if (!(await radio.isChecked())) throw new ErroPortal(`O portal não aceitou a opção ${nome}=${valor}.`);
  await acomodar(page);
  return true;
}

async function buscarNaLista(page, id, busca, esperado) {
  await page.waitForFunction((i) => document.getElementById(i) && !document.getElementById(i).disabled, id, { timeout: 15_000 });
  await page.evaluate((i) => window.jQuery(`#${i}`).select2('open'), id);
  await page.locator('.select2-container--open .select2-search__field').last().pressSequentially(busca, { delay: 50 });
  const regex = new RegExp(`^\\s*${esperado.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.])`, 'i');
  const opcao = page.locator(`#select2-${id}-results li.select2-results__option`).filter({ hasText: regex }).first();
  await opcao.waitFor({ timeout: 20_000 }).catch(() => {
    throw new ErroPortal(`"${esperado}" não apareceu na lista do portal. Confira o .env.`);
  });
  await opcao.click();
  await acomodar(page, 800);
  const escolhido = await page.locator(`#${id}`).evaluate((e) => e.options[e.selectedIndex]?.text ?? '');
  if (!regex.test(escolhido)) throw new ErroPortal(`Pedi "${esperado}" e o portal ficou com "${escolhido}".`);
}

async function escolher(page, id, valor) {
  const campo = page.locator(`#${id}`);
  if (!(await campo.count())) return;
  const ficou = await campo.evaluate((el, v) => {
    const opcao = [...el.options].find((o) => o.value === v || o.text.trim().startsWith(`${v} `));
    if (!opcao) return false;
    window.jQuery(el).val(opcao.value).trigger('change').trigger('chosen:updated');
    return el.value === opcao.value;
  }, valor);
  if (!ficou) throw new ErroPortal(`A opção "${valor}" não existe no campo ${id}.`);
  await acomodar(page);
}

async function preencherDinheiro(page, seletor, centavos) {
  const campo = page.locator(seletor);
  // O campo tem máscara: tenta o texto pronto e, se a máscara mexer, digita só os centavos.
  for (const texto of [formatarCentavos(centavos), String(centavos)]) {
    await campo.fill('');
    await campo.pressSequentially(texto, { delay: 30 });
    await campo.press('Tab');
    await acomodar(page);
    if (paraCentavos(await campo.inputValue()) === centavos) return;
  }
  throw new ErroPortal(`O valor ficou "${await campo.inputValue()}" em vez de ${formatarCentavos(centavos)}.`);
}

async function avancar(page, etapa, proxima) {
  await page.locator('button, a').filter({ hasText: 'Avançar' }).filter({ visible: true }).first().click();
  const chegou = await page.waitForURL(proxima, { timeout: 30_000 }).then(() => true, () => false);
  if (!chegou) {
    await falharSeAviso(page, etapa);
    throw new ErroPortal(`${etapa}: o portal não avançou e não disse o motivo. Veja a janela ou a imagem do erro.`);
  }
  await acomodar(page, 800);
}

export async function entrar(page, { url, login }, avisar) {
  await page.goto(`${url}/Login`);
  const versao = (await page.locator('body').innerText()).match(/\b\d+\.\d+\.\d+\.\d+\b/)?.[0];
  if (versao && versao !== VERSAO_CONHECIDA) avisar(`O portal está na versão ${versao}; a automação foi feita para a ${VERSAO_CONHECIDA}. Confira a nota com atenção.`);

  const dentro = (u) => u.href.startsWith(url) && !/\/(Login|AcessoGovBR)/i.test(u.pathname);
  if (dentro(new URL(page.url()))) return;

  if (login.modo === 'senha') {
    await page.fill('#Inscricao', login.usuario);
    await page.fill('#Senha', login.senha);
    await page.getByRole('button', { name: 'Entrar' }).click();
    const aviso = page.locator('.field-validation-error, .validation-summary-errors, .alert-danger, .jconfirm-box').filter({ visible: true }).first();
    const entrou = page.waitForURL(dentro, { timeout: 30_000 }).then(() => true);
    const recusou = aviso.waitFor({ timeout: 30_000 }).then(() => false);
    await Promise.any([entrou, recusou]).then((ok) => { if (!ok) throw new Error('recusado'); }).catch(async () => {
      await falharSeAviso(page, 'Login');
      throw new ErroPortal('Login: o portal não saiu da tela de acesso. Confira usuário e senha.');
    });
    return;
  }

  await page.locator('a.img-govbr').click();
  // Se a sessão do gov.br ainda vale, ele volta direto para o emissor.
  const cpf = page.locator('#accountId');
  await Promise.race([cpf.waitFor({ timeout: 30_000 }), page.waitForURL(dentro, { timeout: 30_000 })]).catch(() => {});
  if (dentro(new URL(page.url()))) return;
  // A senha do gov.br só pode ser digitada no site do gov.br.
  const exigirGovBr = () => {
    if (new URL(page.url()).hostname !== 'sso.acesso.gov.br') throw new ErroPortal('Login: a página aberta não é a do gov.br.');
  };
  exigirGovBr();
  await cpf.fill(login.usuario);
  await page.locator('#enter-account-id').click();
  avisar('Se aparecer captcha ou código do celular, resolva na janela. Espero até 5 minutos por passo.');
  const senha = page.locator('input[type="password"]').first();
  await senha.waitFor({ timeout: CINCO_MINUTOS }).catch(() => {
    throw new ErroPortal('Login: o gov.br não chegou na tela de senha em 5 minutos.');
  });
  exigirGovBr();
  await senha.fill(login.senha);
  await senha.press('Enter');
  await page.waitForURL(dentro, { timeout: CINCO_MINUTOS }).catch(() => {
    throw new ErroPortal('Login: o gov.br não voltou para o emissor em 5 minutos.');
  });
}

async function pessoas(page, { url, tomador, nota, prestadorCnpj }) {
  await page.goto(`${url}/DPS/Pessoas`);
  await acomodar(page);
  // A ordem importa: a data libera o IBS/CBS, que libera o papel do emitente, que carrega o prestador.
  const data = page.locator('#DataCompetencia');
  await data.fill(nota.competencia);
  await data.press('Tab');
  await acomodar(page, 800);
  await confirmarTroca(page);
  await marcar(page, 'PreencherInfoIBSCBS', '0', { opcional: true });
  await confirmarTroca(page);
  await marcar(page, 'TipoEmitente', '1', { opcional: true });
  await falharSeAviso(page, 'Pessoas');

  await page
    .waitForFunction(() => (document.querySelector('#Prestador_Inscricao')?.value ?? '').length > 5, null, { timeout: 20_000 })
    .catch(() => {
      throw new ErroPortal('Pessoas: o portal não carregou os dados do seu MEI depois da data.');
    });
  const prestador = limparDocumento(await page.inputValue('#Prestador_Inscricao'));
  if (prestador !== prestadorCnpj) throw new ErroPortal(`O portal abriu com o CNPJ ${prestador}, diferente do PRESTADOR_CNPJ.`);
  if (nota.regime) await escolher(page, 'SimplesNacional_RegimeApuracaoTributosSN', nota.regime);
  if ((await data.inputValue()) !== nota.competencia) throw new ErroPortal('Pessoas: a data de competência não ficou no campo.');

  await marcar(page, 'Tomador.LocalDomicilio', '1');
  await page.fill('#Tomador_Inscricao', tomador.documento);
  const pesquisar = page.locator('#btn_Tomador_Inscricao_pesquisar');
  if (await pesquisar.isVisible()) await pesquisar.click();
  else await page.locator('#Tomador_Inscricao').press('Tab');
  const nome = page.locator('#Tomador_Nome');
  await page
    .waitForFunction(() => document.querySelector('#Tomador_Nome')?.value.trim(), null, { timeout: 10_000 })
    .catch(() => {});
  await acomodar(page);
  await falharSeAviso(page, 'Cliente');
  if (!(await nome.inputValue()).trim()) {
    if (!tomador.nome) throw new ErroPortal('Cliente: o portal não achou o nome pelo CPF/CNPJ. Preencha TOMADOR_NOME.');
    await nome.fill(tomador.nome);
  }
  if (tomador.telefone) await page.fill('#Tomador_Telefone', tomador.telefone);
  if (tomador.email) await page.fill('#Tomador_Email', tomador.email);
  await marcar(page, 'Intermediario.LocalDomicilio', '0', { opcional: true });
  await avancar(page, 'Pessoas', /\/DPS\/Servico/i);
}

async function servico(page, { nota }) {
  await buscarNaLista(page, 'LocalPrestacao_CodigoMunicipioPrestacao', nota.municipio.split('/')[0], nota.municipio);
  await buscarNaLista(page, 'ServicoPrestado_CodigoTributacaoNacional', nota.codigo, nota.codigo);
  if (nota.codigoMunicipal) await escolher(page, 'ServicoPrestado_CodigoComplementarMunicipal', nota.codigoMunicipal);
  await marcar(page, 'ServicoPrestado.HaExportacaoImunidadeNaoIncidencia', '0', { opcional: true });
  if (nota.nbs) await escolher(page, 'ServicoPrestado_CodigoNBS', nota.nbs);
  await page.fill('#ServicoPrestado_Descricao', nota.descricao);
  await avancar(page, 'Serviço', /\/DPS\/Tributacao/i);
}

async function valores(page, { nota }) {
  await preencherDinheiro(page, '#Valores_ValorServico', nota.centavos);
  await marcar(page, 'ISSQN.HaRetencao', '0', { opcional: true });
  // 3 = não informar valor aproximado dos tributos, opção aceita para MEI.
  await marcar(page, 'ValorTributos.TipoValorTributos', '3', { opcional: true });
  await avancar(page, 'Valores', /\/DPS\/EmitirNFSe/i);
}

// A última barreira antes de emitir: o que o portal mostra tem que bater com o .env.
export function conferirRevisao(texto, { tomador, nota }) {
  const faltando = [];
  if (!limparDocumento(texto).includes(tomador.documento)) faltando.push('CPF/CNPJ do cliente');
  const valor = formatarCentavos(nota.centavos);
  const numeros = texto.match(/\d[\d.]*,\d{2}(?!\d)/g) ?? [];
  if (!numeros.some((n) => paraCentavos(n) === nota.centavos)) faltando.push(`valor ${valor}`);
  if (!texto.includes(nota.codigo)) faltando.push(`código ${nota.codigo}`);
  return faltando;
}

export async function preencher(page, config, avisar) {
  avisar('Preenchendo pessoas...');
  await pessoas(page, config);
  avisar('Preenchendo serviço...');
  await servico(page, config);
  avisar('Preenchendo valores...');
  await valores(page, config);
  if (!(await page.locator('#btnProsseguir').isVisible())) throw new ErroPortal('Revisão: não achei o botão de emitir.');
  return conferirRevisao(await page.locator('body').innerText(), config);
}

async function acharChave(page) {
  const links = await page.locator('a[href]').evaluateAll((as) => as.map((a) => a.href));
  const noLink = links.map((h) => h.match(/\/(\d{50})(?:\D|$)/)?.[1]).find(Boolean);
  return noLink ?? (await page.locator('body').innerText()).match(/(?<!\d)\d{50}(?!\d)/)?.[0] ?? null;
}

export async function emitir(page) {
  await page.locator('#btnProsseguir').click();
  let chave = null;
  for (let i = 0; i < 30 && !chave; i++) {
    await page.waitForTimeout(1000);
    const naRevisao = await page.locator('#btnProsseguir').isVisible().catch(() => false);
    if (naRevisao) {
      const avisos = await mensagens(page).catch(() => []);
      if (avisos.length) throw new ErroIncerto(`O portal respondeu "${avisos.join(' | ')}"`);
    } else {
      chave = await acharChave(page).catch(() => null);
    }
  }
  if (!chave) throw new ErroIncerto('Cliquei em emitir, mas não achei a chave da nota na tela.');
  return chave;
}

// O portal às vezes exige captcha no download. Nesse caso devolve só o que conseguiu.
export async function baixar(page, url, chave, pasta) {
  const salvos = [];
  for (const [tipo, ext, inicio] of [['NFSe', 'xml', '<'], ['DANFSe', 'pdf', '%PDF']]) {
    try {
      const r = await page.context().request.get(`${url}/Notas/Download/${tipo}/${chave}`, { timeout: 30_000 });
      const corpo = await r.body();
      const cabeca = corpo.subarray(0, 200).toString('utf8').replace(/^﻿/, '').trimStart();
      if (!r.ok() || !cabeca.startsWith(inicio) || /<!doctype html|<html/i.test(cabeca)) continue;
      const arquivo = join(pasta, `${chave}.${ext}`);
      writeFileSync(arquivo, corpo);
      salvos.push(arquivo);
    } catch {
      // A nota já existe; falha no download não pode virar erro de emissão.
    }
  }
  return salvos;
}
