import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { montarConfig } from '../src/config.js';
import { baixar, emitir, entrar, ErroIncerto, preencher } from '../src/portal.js';
import { envExemplo, HOJE } from './exemplo.js';
import { abrirSimulado, CHAVE } from './portal-simulado.js';

let navegador;
before(async () => { navegador = await chromium.launch({ channel: 'chrome' }); });
after(() => navegador?.close());

async function cenario(t, { env = {}, portal = {} } = {}) {
  const simulado = await abrirSimulado(portal);
  const page = await navegador.newPage();
  t.after(async () => { await page.close(); simulado.fechar(); });
  const config = { ...montarConfig({ ...envExemplo, ...env }, HOJE), url: simulado.url };
  return { simulado, page, config, calado: () => {} };
}

test('entra, preenche, confere, emite e baixa', async (t) => {
  const { simulado, page, config, calado } = await cenario(t);
  await entrar(page, config, calado);
  assert.deepEqual(await preencher(page, config, calado), []);
  assert.equal(simulado.emissoes, 0, 'preencher não pode emitir');
  assert.equal(simulado.dados.data, '09/12/2026');
  assert.equal(simulado.dados.municipio, 'Curitiba/PR');
  assert.equal(simulado.dados.codigo, '01.07.01 - Suporte técnico');
  assert.equal(simulado.dados.valor, '1.500,00');
  assert.equal(simulado.dados.email, 'cliente@example.com');

  assert.equal(await emitir(page), CHAVE);
  assert.equal(simulado.emissoes, 1);
  const pasta = mkdtempSync(join(tmpdir(), 'nfse-'));
  t.after(() => rmSync(pasta, { recursive: true }));
  await baixar(page, config.url, CHAVE, pasta);
  assert.deepEqual(readdirSync(pasta), [`${CHAVE}.xml`], 'página de captcha não pode ser salva como PDF');
});

test('senha errada mostra a mensagem do portal', async (t) => {
  const { page, config, calado } = await cenario(t, { env: { LOGIN_SENHA: 'errada' } });
  await assert.rejects(entrar(page, config, calado), /Usuário e\/ou senha inválidos|Confira usuário e senha/);
});

test('para se o portal abrir com outro CNPJ', async (t) => {
  const { page, config, calado } = await cenario(t, { portal: { cnpj: '11.444.777/0001-61' } });
  await entrar(page, config, calado);
  await assert.rejects(preencher(page, config, calado), /diferente do PRESTADOR_CNPJ/);
});

test('acusa valor diferente na revisão', async (t) => {
  const { page, config, calado } = await cenario(t, { portal: { mudarValor: '150,00' } });
  await entrar(page, config, calado);
  assert.deepEqual(await preencher(page, config, calado), ['valor 1.500,00']);
});

test('emissão sem chave na tela vira resultado incerto', { timeout: 90_000 }, async (t) => {
  const { page, config, calado } = await cenario(t, { portal: { semChave: true } });
  await entrar(page, config, calado);
  await preencher(page, config, calado);
  await assert.rejects(emitir(page), ErroIncerto);
});
