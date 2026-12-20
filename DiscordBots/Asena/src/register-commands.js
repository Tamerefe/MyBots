require('dotenv').config();
const { REST, Routes, ApplicationCommandOptionType } = require('discord.js');

const missing = ['TOKEN', 'CLIENT_ID', 'GUILD_ID'].filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(`.env dosyasinda eksik deger var: ${missing.join(', ')}`);
  process.exit(1);
}

const commands = [
  {
    name: 'hey',
    description: 'Replies with hey!',
  },
  {
    name: 'ping',
    description: 'Pong!',
  },
  {
    name: 'math',
    description: 'Adds, subtracts, multiplies or divides two numbers',
    options: [
      {
        name: 'first-number',
        description: 'The first number',
        type: ApplicationCommandOptionType.Number,
        required: true,
      },
      {
        name: 'operator',
        description: 'Select operator',
        type: ApplicationCommandOptionType.String,
        required: true,
        choices: [
          { name: '+', value: '+' },
          { name: '-', value: '-' },
          { name: '*', value: '*' },
          { name: '/', value: '/' }
        ]
      },
      {
        name: 'second-number',
        description: 'The second number',
        type: ApplicationCommandOptionType.Number,
        required: true,
      },
    ]
  },
];

const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);

(async () => {
  try {
    console.log('Registering slash commands...');

    await rest.put(
      Routes.applicationGuildCommands(
        process.env.CLIENT_ID,
        process.env.GUILD_ID
      ),
      { body: commands }
    );

    console.log('Slash commands were registered successfully!');
  } catch (error) {
    console.error(`There was an error: ${error}`);
  }
})();
