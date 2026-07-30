/**
 * Bot WhatsApp - Disparo de Foto
 * Envia fotos do PC quando alguém digita #codigo-numero (ex: #123 envia 123-1.ext, #123-2 envia 123-2.ext).
 * Utiliza o seu número via conexão WhatsApp Web (QR Code).
 */

require('dotenv').config();

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');

// A lista de chats permitidos vem do arquivo .env (variável CHATS_PERMITIDOS),
// para não deixar números e IDs de grupo expostos no código-fonte.
// Se o .env não existir, o bot não inicia (evita responder em todos os chats por acidente).
if (process.env.CHATS_PERMITIDOS === undefined) {
    console.error('ERRO: variável CHATS_PERMITIDOS não encontrada.');
    console.error('Crie o arquivo .env na pasta do bot (use o .env.example como modelo) e tente novamente.');
    process.exit(1);
}

// Configurações principais (definidas no arquivo .env)
const CONFIG = {
    pastaFotos: process.env.PASTA_FOTOS || path.join('C:', 'Fotos Bot Catalogo'),
    // Grupos terminam com @g.us e conversas privadas com @c.us (ou @lid, resolvido em tempo de execução).
    // Vazio = todos os chats.
    chatsPermitidos: process.env.CHATS_PERMITIDOS.split(',').map((id) => id.trim()).filter(Boolean),
    // Ative com DEBUG=1 para logs extras de diagnóstico
    debug: process.env.DEBUG === '1'
};

// Cache lid -> telefone (@c.us), para não resolver o mesmo contato várias vezes
const cacheLidParaTelefone = new Map();

/**
 * Resolve o ID real do chat para comparação com CHATS_PERMITIDOS.
 * O WhatsApp passou a usar @lid em conversas privadas; o .env continua com @c.us.
 * Esta função traduz @lid -> @c.us quando possível.
 */
async function resolverIdsDoChat(chatId) {
    const ids = new Set([chatId]);
    if (!chatId.endsWith('@lid')) return ids;

    if (cacheLidParaTelefone.has(chatId)) {
        const telefone = cacheLidParaTelefone.get(chatId);
        if (telefone) ids.add(telefone);
        return ids;
    }

    try {
        if (typeof client.getContactLidAndPhone === 'function') {
            const resultado = await client.getContactLidAndPhone([chatId]);
            const telefone = resultado && resultado[0] && resultado[0].pn;
            cacheLidParaTelefone.set(chatId, telefone || null);
            if (telefone) {
                ids.add(telefone);
                log(`  -> Contato @lid resolvido para ${telefone}`);
            }
        }
    } catch (err) {
        if (CONFIG.debug) logErro('Não foi possível resolver @lid para telefone:', err.message || err);
        cacheLidParaTelefone.set(chatId, null);
    }
    return ids;
}

async function chatEstaPermitido(chatId) {
    if (CONFIG.chatsPermitidos.length === 0) return true;
    if (CONFIG.chatsPermitidos.includes(chatId)) return true;

    const ids = await resolverIdsDoChat(chatId);
    for (const id of ids) {
        if (CONFIG.chatsPermitidos.includes(id)) return true;
    }

    // Fallback: compara só os dígitos do telefone (cobre variação com/sem o 9º dígito)
    const digitosPermitidos = CONFIG.chatsPermitidos
        .filter((id) => id.endsWith('@c.us'))
        .map((id) => id.replace(/\D/g, ''));
    for (const id of ids) {
        if (!id.endsWith('@c.us')) continue;
        const digitos = id.replace(/\D/g, '');
        if (digitosPermitidos.some((p) => p === digitos || p.endsWith(digitos) || digitos.endsWith(p))) {
            return true;
        }
    }
    return false;
}

// Extensões de imagem aceitas
const EXTENSOES_IMAGEM = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];

// ==== Logs ====
// Tudo que aparece no terminal também é gravado em bot.log, para consulta posterior
// (o terminal se perde ao fechar a janela; o arquivo fica).
const ARQUIVO_LOG = path.join(__dirname, 'bot.log');

function gravarLogEmArquivo(linha) {
    fs.appendFile(ARQUIVO_LOG, linha + '\r\n', () => {
        // Falha ao gravar log em arquivo não deve derrubar nem poluir o bot
    });
}

// Log sempre visível no terminal, com horário, para acompanhar o que o bot está fazendo
function log(...args) {
    const agora = new Date();
    const dataHora = `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR')}`;
    console.log(`[${agora.toLocaleTimeString('pt-BR')}]`, ...args);
    gravarLogEmArquivo(`[${dataHora}] ${args.join(' ')}`);
}

// Erros: aparecem no terminal como erro e também vão para o arquivo
function logErro(...args) {
    const agora = new Date();
    const dataHora = `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR')}`;
    console.error(`[${agora.toLocaleTimeString('pt-BR')}]`, ...args);
    gravarLogEmArquivo(`[${dataHora}] ERRO: ${args.join(' ')}`);
}

// Resume o texto da mensagem para o log (evita despejar mensagens longas no terminal)
function resumirTexto(texto, max = 60) {
    const t = String(texto || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max) + '…' : t;
}

// ==== Textos variados ====
// Sorteia uma frase entre as opções, para o bot não repetir sempre a mesma resposta
// (uma pessoa real também não responde com a frase idêntica todas as vezes).
function escolher(opcoes) {
    return opcoes[Math.floor(Math.random() * opcoes.length)];
}

// Aviso usado apenas quando a pessoa excede o máximo de pedidos em espera (os
// primeiros pedidos extras não geram resposta: ficam guardados e são entregues sozinhos)
const MSGS_MUITOS_PEDIDOS_EM_ESPERA = [
    'Já anotei seus pedidos aqui 📝 Vou mandando as fotos aos poucos. Os outros códigos me manda daqui a pouquinho, tá?',
    'Anotado! 📋 Consigo guardar até 3 pedidos por vez, vou te enviando um por minuto. Os demais manda depois 😉',
    'Calma que já anotei 😄 Vou mandando as fotos uma a uma. O restante me pede daqui a alguns minutos, por favor!'
];

const MSGS_FOTO_NAO_ENCONTRADA = [
    'Infelizmente não temos essa foto, mas vamos providenciar 🙏',
    'Não encontrei essa foto aqui 😕 já vou providenciar!',
    'Essa aqui ainda não tenho no catálogo, mas já anotei pra providenciar 👍',
    'Hmm, não achei essa foto 🤔 Vou verificar e já te retorno.',
    'Ainda não fizemos a foto desse produto 📷 mas vamos providenciar.',
    'Essa não encontrei por aqui 😬 mas já vou dar uma olhada pra você.',
    'Putz, essa ainda não está no nosso catálogo 😅 já vamos providenciar!',
    'Não achei nada com esse código 🔍 Vou verificar e te aviso.'
];

const LEGENDAS_FOTO = [
    (codigo, numero) => `Foto #${codigo}-${numero}`,
    (codigo, numero) => `Aqui está a foto: #${codigo}-${numero} 📸`,
    (codigo, numero) => `#${codigo}-${numero}`,
    (codigo, numero) => `Segue a foto do código #${codigo}-${numero} 👍`,
    (codigo, numero) => `Encontrei! #${codigo}-${numero} 😊`,
    (codigo, numero) => `Essa é a foto do código #${codigo}-${numero} 📷`,
    (codigo, numero) => `Aqui está #${codigo}-${numero}`,
    (codigo, numero) => `Pronto, essa é a foto do código #${codigo}-${numero} ✅`,
    (codigo, numero) => `Foto encontrada: #${codigo}-${numero}`,
    (codigo, numero) => `É essa aqui: #${codigo}-${numero} 📸`
];

// Controle de uso: 1 foto por usuário a cada 1 minuto
const MAX_PEDIDOS_POR_MINUTO = 1;
const JANELA_MINUTO_MS = 60 * 1000;
const usoPorUsuario = new Map(); // id do usuário -> [timestamps dos pedidos]

function verificarLimiteUso(idUsuario) {
    const agora = Date.now();
    let timestamps = usoPorUsuario.get(idUsuario) || [];
    timestamps = timestamps.filter((t) => agora - t < JANELA_MINUTO_MS);
    usoPorUsuario.set(idUsuario, timestamps);
    return timestamps.length < MAX_PEDIDOS_POR_MINUTO;
}

function registrarUso(idUsuario) {
    const agora = Date.now();
    let timestamps = usoPorUsuario.get(idUsuario) || [];
    timestamps = timestamps.filter((t) => agora - t < JANELA_MINUTO_MS);
    timestamps.push(agora);
    usoPorUsuario.set(idUsuario, timestamps);
}

// Remove periodicamente usuários sem pedidos recentes, para o Map não crescer para sempre
// (sem isso, cada usuário que já pediu uma foto uma única vez fica ocupando memória indefinidamente)
const LIMPEZA_RATE_LIMIT_INTERVALO_MS = 10 * 60 * 1000; // 10 minutos
setInterval(() => {
    const agora = Date.now();
    for (const [idUsuario, timestamps] of usoPorUsuario) {
        const ativos = timestamps.filter((t) => agora - t < JANELA_MINUTO_MS);
        if (ativos.length === 0) {
            usoPorUsuario.delete(idUsuario);
        } else {
            usoPorUsuario.set(idUsuario, ativos);
        }
    }
}, LIMPEZA_RATE_LIMIT_INTERVALO_MS).unref();

// ==== Pedidos em espera (rate limit) ====
// Quando a pessoa pede mais fotos do que o limite permite, os pedidos extras NÃO são
// recusados: ficam guardados aqui e são entregues automaticamente conforme o limite
// libera (1 por minuto). A pessoa não precisa pedir de novo. Só há resposta de aviso
// quando ela excede o máximo de pedidos guardados por vez.
const MAX_PEDIDOS_EM_ESPERA = 3;
const pedidosEmEspera = new Map(); // idUsuario -> { itens: [{ comando, msg, chatId }], avisado: boolean }
const entregandoEspera = new Set(); // evita liberar 2 pedidos do mesmo usuário ao mesmo tempo

/**
 * Guarda um pedido para entrega futura. Retorna:
 * - 'guardado'  → pedido ficou na espera (não responde nada agora)
 * - 'duplicado' → mesmo código já está na espera (ignora em silêncio)
 * - 'excedido'  → passou do teto (avisa uma única vez)
 */
function guardarPedidoEmEspera(idUsuario, comando, msg, chatId) {
    let espera = pedidosEmEspera.get(idUsuario);
    if (!espera) {
        espera = { itens: [], avisado: false };
        pedidosEmEspera.set(idUsuario, espera);
    }

    const jaExiste = espera.itens.some(
        (item) => item.comando.codigo === comando.codigo && item.comando.numero === comando.numero
    );
    if (jaExiste) return 'duplicado';

    if (espera.itens.length >= MAX_PEDIDOS_EM_ESPERA) {
        if (espera.avisado) return 'duplicado'; // já avisou nesta rodada, fica em silêncio
        espera.avisado = true;
        return 'excedido';
    }

    espera.itens.push({ comando, msg, chatId });
    return 'guardado';
}

// Verifica a cada poucos segundos se algum pedido em espera já pode ser entregue
// (o rate limit da pessoa liberou) e o coloca na fila normal de envio.
const VERIFICACAO_ESPERA_INTERVALO_MS = 5 * 1000;
setInterval(() => {
    for (const [idUsuario, espera] of pedidosEmEspera) {
        if (espera.itens.length === 0) {
            pedidosEmEspera.delete(idUsuario);
            continue;
        }
        if (entregandoEspera.has(idUsuario)) continue; // já tem um saindo agora
        if (!verificarLimiteUso(idUsuario)) continue; // ainda dentro da janela de 1 minuto
        const item = espera.itens.shift();
        if (espera.itens.length === 0) espera.avisado = false;
        log(`Limite liberou: entregando pedido em espera #${item.comando.codigo}-${item.comando.numero} de ${idUsuario}.`);
        entregandoEspera.add(idUsuario);
        enfileirarPedido(async () => {
            try {
                await atenderPedido(item.msg, item.chatId, idUsuario, item.comando);
            } finally {
                entregandoEspera.delete(idUsuario);
            }
        });
    }
}, VERIFICACAO_ESPERA_INTERVALO_MS).unref();

const client = new Client({
    authStrategy: new LocalAuth({
        dataPath: path.join(__dirname, '.wwebjs_auth')
    }),
    puppeteer: {
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--disable-extensions',
            '--disable-background-networking',
            '--disable-default-apps',
            '--disable-sync',
            '--disable-translate',
            '--no-first-run',
            '--disable-features=TranslateUI',
            '--disable-software-rasterizer'
        ]
    }
});

// ==== Humanização ====
// Simula alguém abrindo a conversa, lendo e digitando antes de responder, em vez de
// responder instantaneamente (o que soa muito "robótico" para quem está do outro lado).
function aguardar(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function aleatorioEntre(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function marcarComoVisto(chatId) {
    try {
        // client.sendSeen() não precisa montar o modelo completo do chat, então não sofre
        // do bug de "channelMetadata" citado no comentário do handler de mensagens abaixo.
        await client.sendSeen(chatId);
    } catch (err) {
        if (CONFIG.debug) console.warn('Não foi possível marcar como visto:', err.message || err);
    }
}

async function simularDigitando(chatId) {
    try {
        // Evita chat.sendStateTyping() (que exige msg.getChat()/client.getChatById()) pelo mesmo
        // motivo: usa direto o helper interno da lib, que só precisa do ID do chat.
        await client.pupPage.evaluate((id) => {
            window.WWebJS.sendChatstate('typing', id);
        }, chatId);
    } catch (err) {
        if (CONFIG.debug) console.warn('Não foi possível simular digitação:', err.message || err);
    }
}

async function prepararRespostaHumana(chatId) {
    await marcarComoVisto(chatId);
    await aguardar(aleatorioEntre(300, 800));
    await simularDigitando(chatId);
    await aguardar(aleatorioEntre(900, 2200));
}

// ==== Fila de pedidos ====
// Mesmo que várias pessoas peçam fotos ao mesmo tempo, o bot atende um pedido por vez
// (afinal é só um número/uma conta enviando tudo) e aguarda um intervalo extra entre
// um pedido e o próximo. Prioriza segurança do número em vez de velocidade de resposta.
const INTERVALO_ENTRE_PEDIDOS_MS_MIN = 1500;
const INTERVALO_ENTRE_PEDIDOS_MS_MAX = 4000;
const filaDePedidos = [];
let filaEmExecucao = false;

function enfileirarPedido(tarefa) {
    filaDePedidos.push(tarefa);
    processarFilaDePedidos();
}

async function processarFilaDePedidos() {
    if (filaEmExecucao) return; // já existe um processamento em andamento
    filaEmExecucao = true;
    try {
        while (filaDePedidos.length > 0) {
            const tarefa = filaDePedidos.shift();
            try {
                await tarefa();
            } catch (err) {
                logErro('Erro ao processar pedido da fila:', err.message || err);
            }
            if (filaDePedidos.length > 0) {
                await aguardar(aleatorioEntre(INTERVALO_ENTRE_PEDIDOS_MS_MIN, INTERVALO_ENTRE_PEDIDOS_MS_MAX));
            }
        }
    } finally {
        filaEmExecucao = false;
    }
}

// ==== Saudação por horário + nome do contato ====
// Na primeira interação de cada usuário no dia, a resposta ganha um cumprimento
// personalizado (ex.: "Bom dia, João!"). Nas interações seguintes do mesmo dia, não repete.
const ultimaSaudacaoPorUsuario = new Map(); // idUsuario -> "AAAA-MM-DD" do último dia já saudado

function dataDeHoje() {
    return new Date().toISOString().slice(0, 10);
}

function saudacaoPorHorario() {
    const hora = new Date().getHours();
    if (hora >= 5 && hora < 12) return 'Bom dia';
    if (hora >= 12 && hora < 18) return 'Boa tarde';
    return 'Boa noite';
}

function ehPrimeiraInteracaoHoje(idUsuario) {
    const hoje = dataDeHoje();
    if (ultimaSaudacaoPorUsuario.get(idUsuario) === hoje) return false;
    ultimaSaudacaoPorUsuario.set(idUsuario, hoje);
    return true;
}

async function obterPrimeiroNome(msg) {
    try {
        const contato = await msg.getContact();
        const nomeCompleto = String(contato.pushname || contato.name || contato.shortName || '').trim();
        if (!nomeCompleto) return null;
        return nomeCompleto.split(' ')[0];
    } catch (err) {
        if (CONFIG.debug) console.warn('Não foi possível obter o nome do contato:', err.message || err);
        return null;
    }
}

/**
 * Monta o prefixo de saudação (ex.: "Bom dia, João! ") só na primeira mensagem
 * do usuário no dia. Retorna string vazia nas demais interações.
 */
async function montarSaudacao(msg, idUsuario) {
    if (!ehPrimeiraInteracaoHoje(idUsuario)) return '';
    const nome = await obterPrimeiroNome(msg);
    const cumprimento = saudacaoPorHorario();
    return nome ? `${cumprimento}, ${nome}! ` : `${cumprimento}! `;
}

function validarConfiguracaoInicial() {
    console.log(`Pasta de fotos configurada: ${CONFIG.pastaFotos}`);
    if (CONFIG.chatsPermitidos.length > 0) {
        console.log(`Chats permitidos (${CONFIG.chatsPermitidos.length}):`);
        for (const id of CONFIG.chatsPermitidos) {
            console.log(`  - ${id}`);
        }
    } else {
        console.log('Chats permitidos: todos (restrição desativada).');
    }
    if (CONFIG.debug) {
        console.log('Modo debug ativado: o Chat ID de cada mensagem será exibido no terminal.');
    }

    if (!fs.existsSync(CONFIG.pastaFotos)) {
        console.warn(`Atenção: pasta de fotos não encontrada em "${CONFIG.pastaFotos}".`);
    }
}

/**
 * Encontra o arquivo de foto pelo código e número.
 * Aceita: nome exato codigo-numero.ext (ex: 123-2.jpg) ou qualquer nome que termine em -codigo-numero.ext
 * (ex: adaptador-mesa-importado-aço-21,1mm-preto-123-2.jpg).
 */
function encontrarFoto(codigo, numero) {
    const codigoTrim = String(codigo).trim();
    const numeroTrim = String(numero).trim();
    const sufixo = `-${codigoTrim}-${numeroTrim}`;

    // 1) Tenta primeiro o nome exato codigo-numero.ext
    for (const ext of EXTENSOES_IMAGEM) {
        const arquivo = path.join(CONFIG.pastaFotos, `${codigoTrim}-${numeroTrim}${ext}`);
        if (fs.existsSync(arquivo) && fs.statSync(arquivo).isFile()) {
            return arquivo;
        }
    }

    // 2) Busca qualquer arquivo cujo nome (sem extensão) termina com -codigo-numero
    try {
        if (!fs.existsSync(CONFIG.pastaFotos)) return null;
        const arquivos = fs.readdirSync(CONFIG.pastaFotos);
        for (const nomeArquivo of arquivos) {
            const ext = path.extname(nomeArquivo).toLowerCase();
            if (!EXTENSOES_IMAGEM.includes(ext)) continue;
            const nomeSemExt = path.basename(nomeArquivo, ext);
            if (nomeSemExt.endsWith(sufixo)) {
                const arquivo = path.join(CONFIG.pastaFotos, nomeArquivo);
                if (fs.statSync(arquivo).isFile()) {
                    return arquivo;
                }
            }
        }
    } catch (err) {
        console.error('Erro ao listar pasta de fotos:', err);
    }
    return null;
}

/**
 * Retorna mensagem amigável para o usuário conforme o tipo de erro ao enviar a foto.
 * Detalhes técnicos continuam no console para diagnóstico.
 */
function mensagemErroEnvio(err) {
    const msg = (err && err.message) ? String(err.message).toLowerCase() : '';
    const code = err && err.code;

    if (code === 'ENOENT' || msg.includes('no such file') || msg.includes('enotfound')) {
        return escolher([
            'A foto não pôde ser lida (arquivo inacessível ou removido).',
            'Não consegui abrir o arquivo dessa foto. Vou verificar aqui.'
        ]);
    }
    if (code === 'EACCES' || msg.includes('permission') || msg.includes('acesso')) {
        return escolher([
            'Sem permissão para ler o arquivo da foto.',
            'Deu um problema de permissão pra acessar essa foto. Já vou verificar.'
        ]);
    }
    if (msg.includes('too large') || msg.includes('tamanho') || msg.includes('size') || msg.includes('payload')) {
        return escolher([
            'A foto é muito grande para enviar. Use uma versão menor (WhatsApp tem limite de tamanho).',
            'Essa foto está grande demais para enviar pelo WhatsApp. Preciso de uma versão menor.'
        ]);
    }
    if (msg.includes('corrupt') || msg.includes('invalid') || msg.includes('formato') || msg.includes('format')) {
        return escolher([
            'A foto pode estar corrompida ou em formato não suportado. Tente outra imagem.',
            'Não consegui enviar essa foto, pode estar com algum problema no arquivo.'
        ]);
    }
    if (msg.includes('timeout') || msg.includes('network') || msg.includes('econnreset')) {
        return escolher([
            'Falha de conexão ao enviar. Tente novamente em instantes.',
            'Deu uma instabilidade na conexão. Pode tentar de novo em um minuto?'
        ]);
    }
    return escolher([
        'Não foi possível enviar a foto. Tente novamente ou use outra foto.',
        'Algo deu errado ao enviar essa foto. Vou verificar e já te retorno.'
    ]);
}

/**
 * Extrai todos os comandos no formato #codigo ou #codigo-numero de uma mensagem
 * (ex: "#123 #456-2" vira dois pedidos). Quando o número não é informado, assume "1".
 * Códigos repetidos na mesma mensagem são ignorados e há um teto por mensagem.
 */
const MAX_CODIGOS_POR_MENSAGEM = 3;

function processarComandos(texto) {
    const comandos = [];
    const vistos = new Set();
    for (const match of texto.matchAll(/#\s*(\d+)(?:\s*-\s*(\d+))?/gi)) {
        const comando = { codigo: match[1], numero: match[2] || '1' };
        const chave = `${comando.codigo}-${comando.numero}`;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        comandos.push(comando);
        if (comandos.length >= MAX_CODIGOS_POR_MENSAGEM) break;
    }
    return comandos;
}

// ==== Registro de fotos faltantes ====
// Toda vez que alguém pede uma foto que não existe, o código fica registrado neste
// arquivo. Assim dá para saber exatamente quais fotos produzir, por demanda real.
const ARQUIVO_FOTOS_FALTANTES = path.join(__dirname, 'fotos-faltantes.txt');

function registrarFotoFaltante(comando, idUsuario) {
    const agora = new Date();
    const dataHora = `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR')}`;
    const linha = `${dataHora} | #${comando.codigo}-${comando.numero} | pedido por ${idUsuario}\r\n`;
    fs.appendFile(ARQUIVO_FOTOS_FALTANTES, linha, (err) => {
        if (err) console.error('Erro ao registrar foto faltante:', err.message || err);
    });
}

/**
 * Obtém o ID serializado da mensagem para citação (quote/reply).
 * Em message_create / @lid / fromMe o msg.id às vezes ainda não está pronto —
 * por isso a foto saía sem a barrinha de "Respondendo a...".
 */
async function obterIdParaCitar(msg, chatId) {
    let id = msg.id && msg.id._serialized;
    if (id) return id;

    // Aguarda o WhatsApp atribuir o ID
    for (let i = 0; i < 8; i++) {
        await aguardar(250);
        try {
            await msg.reload();
        } catch (_) {
            // ignore
        }
        id = msg.id && msg.id._serialized;
        if (id) return id;
    }

    // Último recurso: procura a mensagem recente no chat pelo texto do #codigo
    const corpo = String(msg.body || '').trim();
    if (!corpo || !client.pupPage) return null;

    try {
        const encontrado = await client.pupPage.evaluate(async (destinoChatId, textoBusca) => {
            const chat = await window.WWebJS.getChat(destinoChatId, { getAsModel: false });
            if (!chat || !chat.msgs) return null;
            const lista = chat.msgs.getModelsArray().slice(-30).reverse();
            for (const m of lista) {
                const body = String(m.body || m.caption || '');
                if (body === textoBusca || body.includes(textoBusca)) {
                    return m.id && m.id._serialized ? m.id._serialized : null;
                }
            }
            return null;
        }, chatId, corpo);
        return encontrado || null;
    } catch (_) {
        return null;
    }
}

/**
 * Envia a foto citando (respondendo) a mensagem do #codigo.
 * No WhatsApp isso aparece com a barrinha/quote da mensagem original — igual à imagem 2.
 */
async function enviarFotoComoResposta(msg, chatId, media, caption) {
    const quotedMessageId = await obterIdParaCitar(msg, chatId);
    if (!quotedMessageId) {
        throw new Error('Mensagem original sem ID para citar.');
    }

    // Se o objeto msg ainda não tinha id, preenche para APIs que dependem dele
    if (!msg.id || !msg.id._serialized) {
        msg.id = { ...(msg.id || {}), _serialized: quotedMessageId };
    }

    log(`  -> Citando mensagem ${quotedMessageId}`);

    await client.sendMessage(chatId, media, {
        caption,
        quotedMessageId,
        ignoreQuoteErrors: false
    });
}

/**
 * Atende um pedido de foto de ponta a ponta (humanização + busca + envio).
 * Não faz checagem de rate limit: quem chama decide se envia agora ou guarda em espera.
 */
async function atenderPedido(msg, chatId, idUsuario, comando) {
    const arquivoFoto = encontrarFoto(comando.codigo, comando.numero);

    if (!arquivoFoto) {
        log(`  -> Foto #${comando.codigo}-${comando.numero} NÃO encontrada na pasta. Avisando ${idUsuario}.`);
        registrarFotoFaltante(comando, idUsuario);
        await prepararRespostaHumana(chatId);
        const saudacao = await montarSaudacao(msg, idUsuario);
        await msg.reply(saudacao + escolher(MSGS_FOTO_NAO_ENCONTRADA));
        return;
    }

    try {
        await prepararRespostaHumana(chatId);
        const saudacao = await montarSaudacao(msg, idUsuario);
        const media = MessageMedia.fromFilePath(arquivoFoto);
        const caption = saudacao + escolher(LEGENDAS_FOTO)(comando.codigo, comando.numero);
        await enviarFotoComoResposta(msg, chatId, media, caption);
        registrarUso(idUsuario);
        log(`  -> Foto #${comando.codigo}-${comando.numero} enviada como RESPOSTA (arquivo: ${path.basename(arquivoFoto)}).`);
    } catch (err) {
        logErro('Erro ao enviar foto como resposta:', err.message || err);
        // Última tentativa: ainda tenta citar; só se falhar de vez manda solto (imagem 1)
        try {
            const saudacao = await montarSaudacao(msg, idUsuario);
            const media = MessageMedia.fromFilePath(arquivoFoto);
            const caption = saudacao + escolher(LEGENDAS_FOTO)(comando.codigo, comando.numero);
            const quotedMessageId = await obterIdParaCitar(msg, chatId);
            if (quotedMessageId) {
                await client.sendMessage(chatId, media, {
                    caption,
                    quotedMessageId,
                    ignoreQuoteErrors: false
                });
                registrarUso(idUsuario);
                log(`  -> Foto #${comando.codigo}-${comando.numero} enviada como RESPOSTA (2ª tentativa).`);
                return;
            }
            await client.sendMessage(chatId, media, { caption });
            registrarUso(idUsuario);
            log(`  -> Foto #${comando.codigo}-${comando.numero} enviada SEM citação (não foi possível obter ID da mensagem).`);
        } catch (err2) {
            logErro('Erro ao enviar foto:', err2.message || err2);
            const textoUsuario = mensagemErroEnvio(err2);
            await msg.reply(textoUsuario);
        }
    }
}

// QR Code no terminal para vincular seu número
client.on('qr', (qr) => {
    console.log('\n Escaneie o QR Code abaixo com o WhatsApp no seu celular:\n');
    qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
    botPronto = true;
    if (timerAguardandoReady) {
        clearTimeout(timerAguardandoReady);
        timerAguardandoReady = null;
    }
    log('Bot conectado e pronto. Aguardando comandos no formato #codigo (ex: #123)');
    tentativasReconexao = 0;
});

client.on('authenticated', () => {
    log('Sessão autenticada. Aguardando WhatsApp ficar pronto...');
    if (timerAguardandoReady) clearTimeout(timerAguardandoReady);
    timerAguardandoReady = setTimeout(() => {
        if (botPronto) return;
        logErro('WhatsApp autenticou, mas não ficou pronto a tempo. Reiniciando a sessão...');
        agendarReconexao();
    }, 60 * 1000);
});

client.on('auth_failure', (msg) => {
    botPronto = false;
    logErro('Falha na autenticação:', msg);
});

// Se a conexão com o WhatsApp cair (celular sem internet, sessão encerrada no app, etc.),
// tenta reconectar automaticamente em vez de deixar o bot parado sem avisar.
client.on('disconnected', (motivo) => {
    botPronto = false;
    logErro(`Bot desconectado (motivo: ${motivo}).`);
    agendarReconexao();
});

// Escuta mensagens do WhatsApp.
// Usamos "message_create" (e não só "message") porque o evento "message" IGNORA
// o que VOCÊ envia (fromMe). Como o bot é o seu número, digitar # no celular/Web
// não entrava no handler antigo — por isso parecia que "não respondia".
client.on('message_create', async (msg) => {
    // Evita loop: as fotos que o próprio bot envia também disparam message_create
    // (com legenda contendo #codigo). Só processamos texto puro enviado por você.
    if (msg.fromMe && msg.type !== 'chat') return;

    const chatId = msg.fromMe ? msg.to : msg.from;
    const isGroup = chatId.endsWith('@g.us');
    const chat = { id: { _serialized: chatId }, isGroup };
    const texto = (msg.body || '').trim();
    const origem = msg.fromMe ? ' (você)' : '';

    log(`Mensagem recebida de ${chatId}${isGroup ? ' (grupo)' : ''}${origem}: "${resumirTexto(texto)}"`);

    if (!(await chatEstaPermitido(chatId))) {
        log(`  -> Ignorada: chat "${chatId}" não está na lista de permitidos.`);
        return;
    }

    const comandos = processarComandos(texto);

    if (comandos.length === 0) {
        log('  -> Ignorada: não contém comando no formato #codigo.');
        return;
    }

    const listaCodigos = comandos.map((c) => `#${c.codigo}-${c.numero}`).join(', ');
    log(`  -> ${comandos.length} comando(s) reconhecido(s): ${listaCodigos}. Entrou na fila.`);

    // Cada pedido entra na fila e é atendido em sequência (um por vez), nunca em paralelo.
    // Com vários códigos na mesma mensagem, o 1º sai na hora e os demais caem na espera
    // (rate limit de 1/min), sendo entregues automaticamente um a um.
    for (const comando of comandos) {
        enfileirarPedido(async () => {
            const idUsuario = msg.fromMe
                ? (client.info && client.info.wid && client.info.wid._serialized) || chat.id._serialized
                : (msg.from || msg.author || chat.id._serialized);

            // Dentro do limite: atende na hora. Fora do limite: guarda em espera e a
            // entrega acontece automaticamente quando a janela de 1 minuto liberar.
            if (verificarLimiteUso(idUsuario)) {
                await atenderPedido(msg, chatId, idUsuario, comando);
                return;
            }

            const resultado = guardarPedidoEmEspera(idUsuario, comando, msg, chatId);
            if (resultado === 'guardado') {
                log(`  -> #${comando.codigo}-${comando.numero} guardado em espera (limite de 1/min de ${idUsuario}).`);
            } else if (resultado === 'duplicado') {
                log(`  -> #${comando.codigo}-${comando.numero} ignorado (repetido ou espera cheia já avisada).`);
            } else if (resultado === 'excedido') {
                log(`  -> Espera cheia para ${idUsuario}. Enviando aviso único.`);
                await prepararRespostaHumana(chatId);
                await msg.reply(escolher(MSGS_MUITOS_PEDIDOS_EM_ESPERA));
            }
        });
    }
});

// Reconexão automática com backoff: espera mais tempo a cada tentativa consecutiva (até um limite)
const RECONEXAO_DELAY_BASE_MS = 10 * 1000;
const RECONEXAO_DELAY_MAX_MS = 2 * 60 * 1000;
let tentativasReconexao = 0;
let reconexaoAgendada = false;
let botPronto = false;
let timerAguardandoReady = null;
let iniciandoBot = false;
let encerrando = false;

function agendarReconexao() {
    if (encerrando || reconexaoAgendada) return;
    reconexaoAgendada = true;
    botPronto = false;
    tentativasReconexao += 1;
    const delay = Math.min(RECONEXAO_DELAY_BASE_MS * tentativasReconexao, RECONEXAO_DELAY_MAX_MS);
    log(`Tentando reconectar em ${Math.round(delay / 1000)}s (tentativa ${tentativasReconexao})...`);
    setTimeout(() => {
        reconexaoAgendada = false;
        iniciarBot();
    }, delay);
}

async function iniciarBot() {
    if (encerrando || iniciandoBot) return;
    iniciandoBot = true;
    botPronto = false;
    try {
        // Se já havia browser aberto (reconexão), fecha antes de subir de novo
        if (client.pupBrowser) {
            try {
                await client.destroy();
            } catch (_) {
                // ignora se já estiver fechado
            }
        }
        await client.initialize();
    } catch (err) {
        const erro = err && err.message ? String(err.message) : String(err);
        if (erro.toLowerCase().includes('browser is already running')) {
            logErro('Erro ao iniciar o bot: já existe uma sessão do navegador em uso para este bot.');
            logErro('Feche outras instâncias do bot/Chrome que usem a pasta .wwebjs_auth e inicie novamente.');
            return;
        }
        logErro('Erro ao iniciar o bot:', erro);
        agendarReconexao();
    } finally {
        iniciandoBot = false;
    }
}

// Encerramento limpo: fecha o navegador (Chrome headless) antes de sair,
// evitando que fique um processo travado usando a sessão em .wwebjs_auth
async function encerrarComCuidado(sinal) {
    if (encerrando) return;
    encerrando = true;
    botPronto = false;
    if (timerAguardandoReady) clearTimeout(timerAguardandoReady);
    log(`Recebido ${sinal}. Encerrando o bot...`);
    try {
        await client.destroy();
    } catch (err) {
        console.error('Erro ao encerrar o cliente:', err.message || err);
    }
    process.exit(0);
}

process.on('SIGINT', () => encerrarComCuidado('SIGINT'));
process.on('SIGTERM', () => encerrarComCuidado('SIGTERM'));

validarConfiguracaoInicial();
iniciarBot();
