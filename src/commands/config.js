const {
	SlashCommandBuilder,
	PermissionFlagsBits,
	ActionRowBuilder,
	StringSelectMenuBuilder,
	ChannelSelectMenuBuilder,
	RoleSelectMenuBuilder,
	ButtonBuilder,
	ButtonStyle,
	ChannelType,
	MessageFlags,
} = require("discord.js")

const PLATFORM_OPTIONS = [
	{ label: "Codeforces", value: "codeforces", emoji: "🔴" },
	{ label: "AtCoder", value: "atcoder", emoji: "⚪" },
	{ label: "LeetCode", value: "leetcode", emoji: "🟠" },
	{ label: "CodeChef", value: "codechef", emoji: "🟤" },
]

function buildConfigEmbed(bot, interaction, guildData) {
	const t = (key) => bot.i18n.get(interaction, `commands.config.embed.${key}`)

	const channelText = guildData.notificationChannel ? `<#${guildData.notificationChannel}>` : t("disabled")
	const roleText = guildData.notificationRole ? `<@&${guildData.notificationRole}>` : t("no_role")
	const platformsText =
		guildData.platforms.length > 0 ? guildData.platforms.map((p) => `\`${p}\``).join(", ") : t("no_platforms")
	const dailyText = guildData.dailyChannel ? `<#${guildData.dailyChannel}>` : t("disabled")

	return bot
		.createEmbed("#551976")
		.setTitle(t("title"))
		.setDescription(t("description"))
		.addFields(
			{ name: t("field_notif_channel"), value: channelText, inline: true },
			{ name: t("field_notif_role"), value: roleText, inline: true },
			{ name: t("field_daily_channel"), value: dailyText, inline: true },
			{ name: t("field_platforms"), value: platformsText, inline: false },
		)
}

function buildComponents(bot, interaction, guildData) {
	const t = (key) => bot.i18n.get(interaction, `commands.config.components.${key}`)

	const channelRow = new ActionRowBuilder().addComponents(
		new ChannelSelectMenuBuilder()
			.setCustomId("config_notif_channel")
			.setPlaceholder(t("placeholder_notif_channel"))
			.setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
	)

	const roleRow = new ActionRowBuilder().addComponents(
		new RoleSelectMenuBuilder().setCustomId("config_notif_role").setPlaceholder(t("placeholder_notif_role")),
	)

	const platformRow = new ActionRowBuilder().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId("config_platforms")
			.setPlaceholder(t("placeholder_platforms"))
			.setMinValues(0)
			.setMaxValues(PLATFORM_OPTIONS.length)
			.addOptions(
				PLATFORM_OPTIONS.map((opt) => ({
					...opt,
					default: guildData.platforms.includes(opt.value),
				})),
			),
	)

	const dailyRow = new ActionRowBuilder().addComponents(
		new ChannelSelectMenuBuilder()
			.setCustomId("config_daily_channel")
			.setPlaceholder(t("placeholder_daily_channel"))
			.setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
	)

	const buttonRow = new ActionRowBuilder().addComponents(
		new ButtonBuilder()
			.setCustomId("config_clear_role")
			.setLabel(t("button_clear_role"))
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(!guildData.notificationRole),
		new ButtonBuilder()
			.setCustomId("config_disable_notif")
			.setLabel(t("button_disable_notif"))
			.setStyle(ButtonStyle.Danger)
			.setDisabled(!guildData.notificationChannel),
		new ButtonBuilder()
			.setCustomId("config_disable_daily")
			.setLabel(t("button_disable_daily"))
			.setStyle(ButtonStyle.Danger)
			.setDisabled(!guildData.dailyChannel),
	)

	return [channelRow, roleRow, platformRow, dailyRow, buttonRow]
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName("config")
		.setDescription("Configure contest reminders and daily problem settings for this server")
		.setDescriptionLocalizations({
			"pt-BR": "Configura os lembretes de contests e o problema diário deste servidor",
			"es-ES": "Configura los recordatorios de concursos y el problema diario de este servidor",
		})
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

	execute: async ({ interaction, bot }) => {
		try {
			await interaction.deferReply({ flags: MessageFlags.Ephemeral })

			if (!interaction.guild) {
				return interaction.reply({
					content: bot.i18n.get(interaction, "errors.guild_only"),
					flags: MessageFlags.Ephemeral,
				})
			}

			let guildData = await bot.guildSchema.findById(interaction.guild.id)
			if (!guildData) {
				guildData = await bot.guildSchema.create({ _id: interaction.guild.id })
			}

			const response = await interaction.editReply({
				embeds: [buildConfigEmbed(bot, interaction, guildData)],
				components: buildComponents(bot, interaction, guildData),
			})

			const collector = response.createMessageComponentCollector({
				time: 5 * 60 * 1000,
				filter: (i) => i.user.id === interaction.user.id,
			})

			collector.on("collect", async (i) => {
				try {
					await i.deferUpdate()

					if (i.customId === "config_notif_channel") {
						guildData.notificationChannel = i.values[0]
					} else if (i.customId === "config_notif_role") {
						guildData.notificationRole = i.values[0]
					} else if (i.customId === "config_platforms") {
						guildData.platforms = i.values
					} else if (i.customId === "config_daily_channel") {
						guildData.dailyChannel = i.values[0]
					} else if (i.customId === "config_clear_role") {
						guildData.notificationRole = null
					} else if (i.customId === "config_disable_notif") {
						guildData.notificationChannel = null
					} else if (i.customId === "config_disable_daily") {
						guildData.dailyChannel = null
					}

					await guildData.save()

					await i.editReply({
						embeds: [buildConfigEmbed(bot, interaction, guildData)],
						components: buildComponents(bot, interaction, guildData),
					})
				} catch (err) {
					console.error("config collector error:", err)
				}
			})

			collector.on("end", async () => {
				await interaction.editReply({ components: [] }).catch(() => {})
			})
		} catch (error) {
			console.error(`config: ${error}`)
			await interaction.editReply({
				content: bot.i18n.get(interaction, "errors.exception"),
			})
		}
	},
}
