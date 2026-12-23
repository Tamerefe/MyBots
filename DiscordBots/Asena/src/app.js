require('dotenv').config();
const { Client, Events, IntentsBitField } = require('discord.js');

if (!process.env.TOKEN) {
    console.error('TOKEN bulunamadi. DiscordBots/Asena/.env dosyasina TOKEN=bot_tokeniniz satirini ekleyin.');
    process.exit(1);
}

const client = new Client({
    intents: [
        IntentsBitField.Flags.Guilds,
        IntentsBitField.Flags.GuildMembers,
        IntentsBitField.Flags.GuildMessages,
        IntentsBitField.Flags.MessageContent,
    ]
});

// /math sonucunu hesaplar; 0.1 + 0.2 gibi islemlerde 0.30000000000000004 yerine 0.3 yazar.
// Tam sayilar yuvarlanmaz, yoksa buyuk sayilarin son basamaklari bozulur.
function calculate(num1, operator, num2) {
    let result;
    switch (operator) {
        case '+': result = num1 + num2; break;
        case '-': result = num1 - num2; break;
        case '*': result = num1 * num2; break;
        case '/':
            if (num2 === 0) return { error: 'Sifira bolunemez.' };
            result = num1 / num2;
            break;
        default:
            return { error: 'Bilinmeyen islem.' };
    }
    if (!Number.isFinite(result)) return { error: 'Sonuc cok buyuk.' };
    return { value: Number.isInteger(result) ? result : Number(result.toPrecision(15)) };
}

client.once(Events.ClientReady, (c) => {
    console.log(`${c.user.tag} is online •`);
});

client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;

    try {
        if (message.content.trim().toLowerCase() === 'hello') {
            await message.reply('hello');
        }
    } catch (error) {
        // Cevap gonderilemezse (izin yok, mesaj silindi...) bot cokmesin
        console.error('Mesaja cevap verilemedi:', error);
    }
});

client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    try {
        if (interaction.commandName === 'hey') {
            await interaction.reply('hey!');
        }

        if (interaction.commandName === 'ping') {
            await interaction.reply('pong!');
        }

        if (interaction.commandName === 'math') {
            const num1 = interaction.options.getNumber('first-number');
            const num2 = interaction.options.getNumber('second-number');
            const operator = interaction.options.getString('operator');

            const { value, error } = calculate(num1, operator, num2);
            if (error) {
                await interaction.reply(`${num1} ${operator} ${num2}: ${error}`);
            } else {
                await interaction.reply(`${num1} ${operator} ${num2} = ${value}`);
            }
        }
    } catch (error) {
        // Cevap gonderilemezse bot cokmesin
        console.error(`/${interaction.commandName} komutuna cevap verilemedi:`, error);
    }
});

if (require.main === module) {
    client.login(process.env.TOKEN);
}

module.exports = { calculate };
