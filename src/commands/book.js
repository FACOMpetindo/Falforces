const { SlashCommandBuilder } = require("discord.js")

module.exports = {
	data: new SlashCommandBuilder()
		.setName("book")
		.setNameLocalizations({
			"pt-BR": "livreto",
			"es-ES": "libro",
		})
		.setDescription("Check out FACOMpetindo's competitive programming book")
		.setDescriptionLocalizations({
			"pt-BR": "Confira o livreto de programação competitiva do FACOMpetindo",
			"es-ES": "Consulta el libro de programación competitiva de FACOMpetindo",
		}),
	execute: async ({ interaction, bot }) => {
		try {
			await interaction.deferReply().catch(() => {})

			answer = await bot.editReply(interaction, {
				content: bot.i18n.get(interaction, "commands.book.response"),
			})
		} catch (error) {
			console.error(`book: ${error}`)
			bot.editReply(interaction, {
				content: bot.i18n.get(interaction, "errors.exception"),
			})
		}
	},
}
