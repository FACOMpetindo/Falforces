const crypto = require("crypto")
const {
	SlashCommandBuilder,
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	ComponentType,
	MessageFlags,
} = require("discord.js")
const User = require("../schemas/user")
const Profile = require("../schemas/profile")
const { validateHandle, verifyCodeforcesToken } = require("../handlers/validator")

const PLATFORM = "codeforces"
const PLATFORM_LABEL = "Codeforces"
const VERIFICATION_TTL_MS = 15 * 60 * 1000
const BUTTON_PREFIX = "vincular_confirmar:"

const KNOWN_ERROR_REASONS = new Set(["invalid_format", "not_found", "timeout", "network_error"])

function generateToken() {
	return `FACOM-${crypto.randomBytes(3).toString("hex").toUpperCase()}`
}

async function finalizeLink({ interaction, bot, handle, meta }) {
	const normalizedHandle = handle
	const profileId = `${PLATFORM}:${normalizedHandle}`

	// Se já tinha outro profile do Codeforces vinculado, limpa o discordId do antigo
	const existingUser = await User.findById(interaction.user.id).lean()
	const oldProfileId = existingUser?.profiles?.find((id) => id.startsWith(`${PLATFORM}:`) && id !== profileId)

	if (oldProfileId) {
		await Profile.updateOne({ _id: oldProfileId }, { $set: { discordId: null } })
	}

	// Cria ou atualiza o profile já ligando ao discordId
	await Profile.findOneAndUpdate(
		{ _id: profileId },
		{
			$set: {
				platform: PLATFORM,
				handle: normalizedHandle,
				discordId: interaction.user.id,
				...(meta?.rating != null ? { rating: meta.rating } : {}),
				...(meta?.rank ? { rank: meta.rank } : {}),
			},
		},
		{ upsert: true, new: true },
	)

	// Atualiza o User e adiciona o profileId no array profiles
	await User.findOneAndUpdate(
		{ _id: interaction.user.id },
		{
			$set: {
				[`handles.${PLATFORM}`]: normalizedHandle,
				[`verified.${PLATFORM}`]: true,
				linkedAt: new Date(),
			},
			$addToSet: { profiles: profileId },
		},
		{ upsert: true, new: true },
	)

	// $pull separado porque o MongoDB não aceita $addToSet e $pull no mesmo campo na mesma operação
	if (oldProfileId) {
		await User.updateOne({ _id: interaction.user.id }, { $pull: { profiles: oldProfileId } })
	}

	const extra = []
	if (meta?.rating != null) {
		extra.push(
			bot.i18n.get(interaction, "commands.vincular.conta.extra_rating", {
				RATING: meta.rating,
			}),
		)
	}
	if (meta?.rank) {
		extra.push(
			bot.i18n.get(interaction, "commands.vincular.conta.extra_rank", {
				RANK: meta.rank,
			}),
		)
	}

	const extraText = extra.length > 0 ? ` (${extra.join(", ")})` : ""

	return await bot.editReply(interaction, {
		content: bot.i18n.get(interaction, "commands.vincular.conta.success", {
			PLATFORM: PLATFORM_LABEL,
			HANDLE: normalizedHandle,
			EXTRA: extraText,
		}),
		components: [],
	})
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName("vincular")
		.setDescription("Link or manage your Codeforces profile")
		.setDescriptionLocalizations({
			"pt-BR": "Vincule ou gerencie seu perfil do Codeforces",
			"es-ES": "Vincula o gestiona tu perfil de Codeforces",
		})
		.addSubcommand((sub) =>
			sub
				.setName("conta")
				.setDescription("Link your Codeforces handle")
				.setDescriptionLocalizations({
					"pt-BR": "Vincula seu handle do Codeforces",
					"es-ES": "Vincula tu handle de Codeforces",
				})
				.addStringOption((opt) =>
					opt
						.setName("handle")
						.setDescription("Your username on Codeforces")
						.setDescriptionLocalizations({
							"pt-BR": "Seu nome de usuário no Codeforces",
							"es-ES": "Tu nombre de usuario en Codeforces",
						})
						.setRequired(true),
				),
		)
		.addSubcommand((sub) =>
			sub
				.setName("ver")
				.setDescription("Show linked Codeforces handle")
				.setDescriptionLocalizations({
					"pt-BR": "Mostra o handle do Codeforces vinculado",
					"es-ES": "Muestra el handle de Codeforces vinculado",
				})
				.addUserOption((opt) =>
					opt.setName("usuario").setDescription("Discord user").setDescriptionLocalizations({
						"pt-BR": "Usuário do Discord",
						"es-ES": "Usuario de Discord",
					}),
				),
		)
		.addSubcommand((sub) =>
			sub.setName("desvincular").setDescription("Remove your Codeforces link").setDescriptionLocalizations({
				"pt-BR": "Remove o vínculo com o Codeforces",
				"es-ES": "Elimina el vínculo con Codeforces",
			}),
		),
	execute: async ({ interaction, bot }) => {
		try {
			await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {})

			const sub = interaction.options.getSubcommand()

			if (sub === "ver") {
				const target = interaction.options.getUser("usuario") ?? interaction.user
				const doc = await User.findOne({ _id: target.id }).lean()

				const h = doc?.handles?.[PLATFORM]
				const ok = doc?.verified?.[PLATFORM] ? "✅" : "⏳"
				const value = h ? `\`${h}\` ${ok}` : bot.i18n.get(interaction, "commands.vincular.ver.not_linked")

				const line = bot.i18n.get(interaction, "commands.vincular.ver.line", {
					PLATFORM: PLATFORM_LABEL,
					VALUE: value,
				})

				const title = bot.i18n.get(interaction, "commands.vincular.ver.title", {
					USERNAME: target.username,
				})

				return await bot.editReply(interaction, {
					content: `**${title}**\n${line}`,
				})
			}

			if (sub === "desvincular") {
				const userDoc = await User.findById(interaction.user.id).lean()
				const oldProfileId = userDoc?.profiles?.find((id) => id.startsWith(`${PLATFORM}:`))

				if (oldProfileId) {
					await Profile.updateOne({ _id: oldProfileId }, { $set: { discordId: null } })
				}

				await User.updateOne(
					{ _id: interaction.user.id },
					{
						$set: {
							[`handles.${PLATFORM}`]: null,
							[`verified.${PLATFORM}`]: false,
						},
						...(oldProfileId ? { $pull: { profiles: oldProfileId } } : {}),
					},
				)

				return await bot.editReply(interaction, {
					content: bot.i18n.get(interaction, "commands.vincular.desvincular.success", {
						PLATFORM: PLATFORM_LABEL,
					}),
				})
			}

			const rawHandle = interaction.options.getString("handle").trim()
			const check = await validateHandle(PLATFORM, rawHandle)

			if (!check.valid) {
				const errorKey = KNOWN_ERROR_REASONS.has(check.reason)
					? `commands.vincular.errors.${check.reason}`
					: "commands.vincular.errors.default"

				return await bot.editReply(interaction, {
					content: bot.i18n.get(interaction, errorKey, {
						PLATFORM: PLATFORM_LABEL,
						HANDLE: rawHandle,
					}),
				})
			}

			const normalizedHandle = check.normalizedHandle ?? rawHandle
			const token = generateToken()
			const customId = `${BUTTON_PREFIX}${interaction.user.id}`

			const row = new ActionRowBuilder().addComponents(
				new ButtonBuilder().setCustomId(customId).setLabel("Confirmar verificação").setStyle(ButtonStyle.Success),
			)

			const message = await bot.editReply(interaction, {
				content: [
					`Para confirmar que **${normalizedHandle}** é seu no Codeforces:`,
					`1. Acesse **Settings → Social** no Codeforces e coloque \`${token}\` em **First Name** ou **Organization**.`,
					`2. Salve o perfil e clique em **Confirmar verificação** (expira em 15 minutos).`,
					`Depois de vincular, você já pode remover o código do perfil.`,
				].join("\n"),
				components: [row],
			})

			const collector = message.createMessageComponentCollector({
				componentType: ComponentType.Button,
				filter: (i) => i.customId === customId,
				time: VERIFICATION_TTL_MS,
			})

			collector.on("collect", async (btnInteraction) => {
				try {
					if (btnInteraction.user.id !== interaction.user.id) {
						return await btnInteraction.reply({
							content: "Apenas quem iniciou o vínculo pode confirmar este botão.",
							flags: MessageFlags.Ephemeral,
						})
					}

					await btnInteraction.deferUpdate().catch(() => {})

					const verification = await verifyCodeforcesToken(normalizedHandle, token)

					if (!verification.ok) {
						const reasonMsg =
							verification.reason === "timeout" || verification.reason === "network_error"
								? "Não consegui consultar o Codeforces agora. Tente clicar em **Confirmar verificação** de novo em instantes."
								: `Ainda não encontrei \`${token}\` no perfil **${normalizedHandle}** (verifique **First Name** ou **Organization** e tente de novo).`

						return await bot.editReply(interaction, {
							content: reasonMsg,
							components: [row],
						})
					}

					collector.stop("verified")

					await finalizeLink({
						interaction,
						bot,
						handle: verification.normalizedHandle ?? normalizedHandle,
						meta: verification.meta ?? check.meta,
					})
				} catch (err) {
					console.error(`vincular collector: ${err}`)
					await bot.editReply(interaction, {
						content: bot.i18n.get(interaction, "errors.exception"),
						components: [],
					})
					collector.stop("error")
				}
			})

			collector.on("end", async (_collected, reason) => {
				if (reason === "time") {
					await bot
						.editReply(interaction, {
							content: "Esse código expirou. Rode `/vincular conta` de novo para gerar outro.",
							components: [],
						})
						.catch(() => {})
				}
			})
		} catch (error) {
			console.error(`vincular: ${error}`)
			await bot.editReply(interaction, {
				content: bot.i18n.get(interaction, "errors.exception"),
			})
		}
	},
}
