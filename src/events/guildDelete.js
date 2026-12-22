module.exports = {
	name: "guildDelete",
	execute: async (guild, bot) => {
		try {
			console.log(`[guildDelete] Guild removida: ${guild.name} (${guild.id})`)
			await bot.guildSchema.deleteOne({ _id: guild.id })
		} catch (error) {
			console.error(`[guildDelete] Falha ao limpar guild ${guild.id}:`, error)
		}
	},
}
