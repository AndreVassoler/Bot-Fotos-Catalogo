/**
 * Bot WhatsApp - Disparo de Foto
 * Envia fotos do PC quando alguém digita #codigo (ex: #123 ou #123-1). As fotos no disco são codigo-1.ext.
 * Utiliza o seu número via conexão WhatsApp Web (QR Code).
 */

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');

// Pasta onde ficam as fotos (nome exato codigo-1.ext ou qualquer nome terminando em -codigo-1.ext)
const PASTA_FOTOS = path.join('C:', 'Fotos Bot Catalogo');

// Extensões de imagem aceitas
const EXTENSOES_IMAGEM = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];

// ID do grupo em que o bot pode responder
const ID_GRUPO_PERMITIDO = '554497220050-1530625715@g.us';

// Controle de uso: 1 foto por usuário a cada 1 minuto
const MAX_PEDIDOS_POR_MINUTO = 1;
const JANELA_MINUTO_MS = 60 * 1000;
const usoPorUsuario = new Map(); // id do usuário -> [timestamps dos pedidos]

function verificarLimiteUso(idUsuario) {
    const agora = Date.now();
    let timestamps = usoPorUsuario.get(idUsuario) || [];
    timestamps = timestamps.filter((t) => agora - t < JANELA_MINUTO_MS);
    if (timestamps.length >= MAX_PEDIDOS_POR_MINUTO) return false;
    timestamps.push(agora);
    usoPorUsuario.set(idUsuario, timestamps);
    return true;
}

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

/**
 * Encontra o arquivo de foto pelo código.
 * Aceita: nome exato codigo-1.ext (ex: 123-1.jpg) ou qualquer nome que termine em -codigo-1.ext
 * (ex: adaptador-mesa-importado-aço-21,1mm-preto-123-1.jpg).
 */
function encontrarFoto(codigo) {
    const codigoTrim = String(codigo).trim();
    const sufixo = `-${codigoTrim}-1`;

    // 1) Tenta primeiro o nome exato codigo-1.ext
    for (const ext of EXTENSOES_IMAGEM) {
        const arquivo = path.join(PASTA_FOTOS, `${codigoTrim}-1${ext}`);
        if (fs.existsSync(arquivo) && fs.statSync(arquivo).isFile()) {
            return arquivo;
        }
    }

    // 2) Busca qualquer arquivo cujo nome (sem extensão) termina com -codigo-1
    try {
        if (!fs.existsSync(PASTA_FOTOS)) return null;
        const arquivos = fs.readdirSync(PASTA_FOTOS);
        for (const nomeArquivo of arquivos) {
            const ext = path.extname(nomeArquivo).toLowerCase();
            if (!EXTENSOES_IMAGEM.includes(ext)) continue;
            const nomeSemExt = path.basename(nomeArquivo, ext);
            if (nomeSemExt.endsWith(sufixo)) {
                const arquivo = path.join(PASTA_FOTOS, nomeArquivo);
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
        return 'A foto não pôde ser lida (arquivo inacessível ou removido).';
    }
    if (code === 'EACCES' || msg.includes('permission') || msg.includes('acesso')) {
        return 'Sem permissão para ler o arquivo da foto.';
    }
    if (msg.includes('too large') || msg.includes('tamanho') || msg.includes('size') || msg.includes('payload')) {
        return 'A foto é muito grande para enviar. Use uma versão menor (WhatsApp tem limite de tamanho).';
    }
    if (msg.includes('corrupt') || msg.includes('invalid') || msg.includes('formato') || msg.includes('format')) {
        return 'A foto pode estar corrompida ou em formato não suportado. Tente outra imagem.';
    }
    if (msg.includes('timeout') || msg.includes('network') || msg.includes('econnreset')) {
        return 'Falha de conexão ao enviar. Tente novamente em instantes.';
    }
    return 'Não foi possível enviar a foto. Tente novamente ou use outra foto.';
}

/**
 * Processa mensagem no formato #codigo ou #codigo-numero (ex: #123 ou #123-1). O número após - é ignorado.
 */
function processarComando(texto) {
    const match = texto.match(/#\s*(\d+)(?:\s*-\s*\d+)?/i);
    if (!match) return null;
    return { codigo: match[1] };
}

// QR Code no terminal para vincular seu número
client.on('qr', (qr) => {
    console.log('\n Escaneie o QR Code abaixo com o WhatsApp no seu celular:\n');
    qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
    console.log('\n Bot conectado e pronto. Aguardando comandos no formato #codigo (ex: #123)\n');
});

client.on('authenticated', () => {
    console.log(' Sessão autenticada.');
});

client.on('auth_failure', (msg) => {
    console.error(' Falha na autenticação:', msg);
});

// Escuta todas as mensagens recebidas
client.on('message', async (msg) => {
    const chat = await msg.getChat();
    // Temporário: para descobrir o ID do grupo, mande qualquer mensagem no grupo e veja no terminal
    console.log('Chat ID:', chat.id._serialized, '| É grupo?', chat.isGroup);

    if (ID_GRUPO_PERMITIDO && chat.id._serialized !== ID_GRUPO_PERMITIDO) {
        return; // ignora mensagens de outros chats/grupos
    }

    const texto = (msg.body || '').trim();
    const comando = processarComando(texto);

    if (!comando) return;

    const idUsuario = msg.from || msg.author || chat.id._serialized;
    if (!verificarLimiteUso(idUsuario)) {
        await msg.reply('Muitos pedidos em pouco tempo. Aguarde um minuto e tente novamente.');
        return;
    }

    const arquivoFoto = encontrarFoto(comando.codigo);

    if (!arquivoFoto) {
        await msg.reply('Infelizmente não temos essa foto, mas vamos providenciar');
        return;
    }

    try {
        const media = MessageMedia.fromFilePath(arquivoFoto);
        await client.sendMessage(chat.id._serialized, media, {
            caption: `Foto #${comando.codigo}-1`
        });
    } catch (err) {
        console.error('Erro ao enviar foto:', err.message || err);
        const textoUsuario = mensagemErroEnvio(err);
        await msg.reply(textoUsuario);
    }
});

client.initialize().catch((err) => {
    console.error('Erro ao iniciar o bot:', err);
});
