const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require("discord.js")
const User = require("../schemas/user")
const Profile = require("../schemas/profile")

// Guarda os IDs de usuários atualmente em duelo (evita duelos simultâneos)
const activeDuels = new Set()

async function recordDuelResult(winnerId, loserId, isDraw = false) {
	const now = new Date()
	if (isDraw) {
		await Promise.all([
			User.updateOne({ _id: winnerId }, { $inc: { "stats.duel.draws": 1 }, $set: { "stats.duel.lastDuelAt": now } }),
			User.updateOne({ _id: loserId }, { $inc: { "stats.duel.draws": 1 }, $set: { "stats.duel.lastDuelAt": now } }),
		])
		return
	}

	await Promise.all([
		User.updateOne({ _id: winnerId }, { $inc: { "stats.duel.wins": 1 }, $set: { "stats.duel.lastDuelAt": now } }),
		User.updateOne({ _id: loserId }, { $inc: { "stats.duel.losses": 1 }, $set: { "stats.duel.lastDuelAt": now } }),
	])
}

async function resolveCodeforcesHandle(discordId, explicitHandle) {
	if (explicitHandle) {
		return { handle: explicitHandle.trim(), verified: null, source: "option" }
	}

	const userDoc = await User.findById(discordId).lean()
	const savedHandle = userDoc?.handles?.codeforces
	if (savedHandle) {
		return {
			handle: savedHandle,
			verified: Boolean(userDoc?.verified?.codeforces),
			source: "user",
		}
	}

	// Fallback caso exista um profile antigo com discordId preenchido
	const profileDoc = await Profile.findOne({ discordId, platform: "codeforces" }).lean()
	if (profileDoc?.handle) {
		return {
			handle: profileDoc.handle,
			verified: Boolean(userDoc?.verified?.codeforces),
			source: "profile",
		}
	}

	return null
}

async function getUserInfo(handle) {
	const res = await fetch(`https://codeforces.com/api/user.info?handles=${encodeURIComponent(handle)}`)
	const json = await res.json()
	if (json.status !== "OK" || !json.result?.[0]) return null
	return json.result[0]
}

function calculateFairRating(user1, user2) {
	const r1 = user1.rating > 0 ? user1.rating : 800
	const r2 = user2.rating > 0 ? user2.rating : 800
	const avg = (r1 + r2) / 2
	let rounded = Math.round(avg / 100) * 100

	if (Math.abs(r1 - r2) >= 200) {
		rounded -= 100
	}

	return Math.max(800, Math.min(3500, rounded))
}

async function getSolvedSet(handle) {
	const res = await fetch(
		`https://codeforces.com/api/user.status?handle=${encodeURIComponent(handle)}&from=1&count=10000`,
	)
	const json = await res.json()
	const solved = new Set()
	if (json.status === "OK") {
		for (const sub of json.result) {
			if (sub.verdict === "OK") {
				solved.add(`${sub.problem.contestId}${sub.problem.index}`)
			}
		}
	}
	return solved
}

async function hasSolvedProblem(handle, contestId, index) {
	const res = await fetch(`https://codeforces.com/api/user.status?handle=${encodeURIComponent(handle)}&from=1&count=15`)
	const json = await res.json()
	if (json.status !== "OK") return false
	return json.result.some(
		(sub) => sub.verdict === "OK" && sub.problem.contestId === contestId && sub.problem.index === index,
	)
}

async function pickDuelProblem(handle1, handle2, targetRating) {
	const [problemsRes, solved1, solved2] = await Promise.all([
		fetch("https://codeforces.com/api/problemset.problems"),
		getSolvedSet(handle1),
		getSolvedSet(handle2),
	])

	const json = await problemsRes.json()
	const available = json.result.problems.filter((p) => {
		const id = `${p.contestId}${p.index}`
		return p.rating && !p.tags.includes("*special") && !solved1.has(id) && !solved2.has(id)
	})

	for (const offset of [0, -100, 100]) {
		const candidates = available.filter((p) => p.rating === targetRating + offset)
		if (candidates.length > 0) {
			return candidates[Math.floor(Math.random() * candidates.length)]
		}
	}

	return null
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName("duel")
		.setNameLocalizations({
			"pt-BR": "duelo",
			"es-ES": "duelo",
		})
		.setDescription("Challenge another user to a Codeforces duel")
		.setDescriptionLocalizations({
			"pt-BR": "Desafia outro usuário para um duelo no Codeforces",
			"es-ES": "Desafía a otro usuario a un duelo en Codeforces",
		})
		.addUserOption((opt) =>
			opt
				.setName("opponent")
				.setNameLocalizations({ "pt-BR": "oponente", "es-ES": "oponente" })
				.setDescription("User to duel")
				.setDescriptionLocalizations({ "pt-BR": "Usuário para desafiar", "es-ES": "Usuario a desafiar" })
				.setRequired(true),
		)
		.addStringOption((opt) =>
			opt
				.setName("your_handle")
				.setNameLocalizations({ "pt-BR": "seu_handle", "es-ES": "tu_handle" })
				.setDescription("Override your linked Codeforces handle")
				.setDescriptionLocalizations({
					"pt-BR": "Sobrescreve seu handle vinculado no Codeforces",
					"es-ES": "Sobrescribe tu handle vinculado en Codeforces",
				})
				.setRequired(false),
		)
		.addStringOption((opt) =>
			opt
				.setName("opponent_handle")
				.setNameLocalizations({ "pt-BR": "handle_oponente", "es-ES": "handle_oponente" })
				.setDescription("Override opponent's linked Codeforces handle")
				.setDescriptionLocalizations({
					"pt-BR": "Sobrescreve o handle vinculado do oponente",
					"es-ES": "Sobrescribe el handle vinculado del oponente",
				})
				.setRequired(false),
		)
		.addIntegerOption((opt) =>
			opt
				.setName("time")
				.setNameLocalizations({ "pt-BR": "tempo", "es-ES": "tiempo" })
				.setDescription("Duel duration in minutes (default: 30)")
				.setDescriptionLocalizations({
					"pt-BR": "Duração do duelo em minutos (padrão: 30)",
					"es-ES": "Duración del duelo en minutos (predeterminado: 30)",
				})
				.setMinValue(5)
				.setMaxValue(120)
				.setRequired(false),
		),

	execute: async ({ interaction, bot }) => {
		const t = (key, vars) => bot.i18n.get(interaction, `commands.duel.${key}`, vars)

		const challenger = interaction.user
		const opponent = interaction.options.getUser("opponent")
		const explicitHandle1 = interaction.options.getString("your_handle")
		const explicitHandle2 = interaction.options.getString("opponent_handle")
		const durationMin = interaction.options.getInteger("time") || 30

		if (opponent.id === challenger.id) {
			return interaction.reply({ content: t("self_duel"), flags: MessageFlags.Ephemeral })
		}
		if (opponent.bot) {
			return interaction.reply({ content: t("bot_duel"), flags: MessageFlags.Ephemeral })
		}
		if (activeDuels.has(challenger.id) || activeDuels.has(opponent.id)) {
			return interaction.reply({ content: t("already_in_duel"), flags: MessageFlags.Ephemeral })
		}

		await interaction.deferReply()

		try {
			const [resolved1, resolved2] = await Promise.all([
				resolveCodeforcesHandle(challenger.id, explicitHandle1),
				resolveCodeforcesHandle(opponent.id, explicitHandle2),
			])

			if (!resolved1) {
				return interaction.editReply({
					content: `Você ainda não vinculou seu Codeforces. Use \`/vincular conta\` ou informe \`seu_handle\`.`,
				})
			}
			if (!resolved2) {
				return interaction.editReply({
					content: `<@${opponent.id}> ainda não vinculou o Codeforces. Peça para usar \`/vincular conta\` ou informe \`handle_oponente\`.`,
				})
			}

			// Se quiser exigir conta verificada quando vier do banco:
			// if (resolved1.source !== "option" && !resolved1.verified) ...
			// if (resolved2.source !== "option" && !resolved2.verified) ...

			const [cfUser1, cfUser2] = await Promise.all([getUserInfo(resolved1.handle), getUserInfo(resolved2.handle)])

			if (!cfUser1) {
				return interaction.editReply({ content: t("invalid_handle", { HANDLE: resolved1.handle }) })
			}
			if (!cfUser2) {
				return interaction.editReply({ content: t("invalid_handle", { HANDLE: resolved2.handle }) })
			}

			const handle1 = cfUser1.handle
			const handle2 = cfUser2.handle
			const fairRating = calculateFairRating(cfUser1, cfUser2)

			const inviteEmbed = bot
				.createEmbed("#FFA116")
				.setTitle(t("invite_title"))
				.setDescription(
					t("invite_desc", {
						CHALLENGER: `<@${challenger.id}> (\`${handle1}\`)`,
						OPPONENT: `<@${opponent.id}> (\`${handle2}\`)`,
						RATING: fairRating,
						TIME: durationMin,
					}),
				)

			const inviteRow = new ActionRowBuilder().addComponents(
				new ButtonBuilder().setCustomId("duel_accept").setLabel(t("btn_accept")).setStyle(ButtonStyle.Success),
				new ButtonBuilder().setCustomId("duel_decline").setLabel(t("btn_decline")).setStyle(ButtonStyle.Danger),
			)

			const msg = await interaction.editReply({
				content: `<@${opponent.id}>`,
				embeds: [inviteEmbed],
				components: [inviteRow],
			})

			const inviteCollector = msg.createMessageComponentCollector({
				time: 10 * 60 * 1000,
				filter: (i) => i.user.id === opponent.id,
			})

			inviteCollector.on("collect", async (i) => {
				await i.deferUpdate()

				if (i.customId === "duel_decline") {
					inviteCollector.stop("declined")
					return i.editReply({
						content: t("declined", { OPPONENT: `<@${opponent.id}>` }),
						embeds: [],
						components: [],
					})
				}

				inviteCollector.stop("accepted")

				const problem = await pickDuelProblem(handle1, handle2, fairRating)
				if (!problem) {
					return i.editReply({ content: t("no_problem"), embeds: [], components: [] })
				}

				activeDuels.add(challenger.id)
				activeDuels.add(opponent.id)

				const endTimestamp = Math.floor(Date.now() / 1000) + durationMin * 60
				const problemUrl = `https://codeforces.com/problemset/problem/${problem.contestId}/${problem.index}`

				const duelEmbed = bot
					.createEmbed("#C12127")
					.setTitle(t("started_title"))
					.setDescription(
						t("started_desc", {
							CHALLENGER: `<@${challenger.id}> (\`${handle1}\`)`,
							OPPONENT: `<@${opponent.id}> (\`${handle2}\`)`,
							TITLE: `${problem.contestId}${problem.index} - ${problem.name}`,
							URL: problemUrl,
							RATING: problem.rating,
							END_TIME: `<t:${endTimestamp}:R>`,
						}),
					)

				const duelRow = new ActionRowBuilder().addComponents(
					new ButtonBuilder().setCustomId("duel_check").setLabel(t("btn_check")).setStyle(ButtonStyle.Primary),
					new ButtonBuilder().setCustomId("duel_give_up").setLabel(t("btn_give_up")).setStyle(ButtonStyle.Secondary),
				)

				await i.editReply({
					content: `<@${challenger.id}> <@${opponent.id}>`,
					embeds: [duelEmbed],
					components: [duelRow],
				})

				let finished = false
				let checkInterval = null

				const finishDuel = async (text) => {
					if (finished) return
					finished = true
					if (checkInterval) clearInterval(checkInterval)
					activeDuels.delete(challenger.id)
					activeDuels.delete(opponent.id)
					duelCollector.stop("finished")
					await interaction.editReply({ content: text, components: [] }).catch(() => {})
				}

				const checkSubmissions = async () => {
					const [s1, s2] = await Promise.all([
						hasSolvedProblem(handle1, problem.contestId, problem.index),
						hasSolvedProblem(handle2, problem.contestId, problem.index),
					])
					if (s1) {
						await recordDuelResult(challenger.id, opponent.id)
						return finishDuel(t("winner", { WINNER: `<@${challenger.id}>`, LOSER: `<@${opponent.id}>` }))
					}
					if (s2) {
						await recordDuelResult(opponent.id, challenger.id)
						return finishDuel(t("winner", { WINNER: `<@${opponent.id}>`, LOSER: `<@${challenger.id}>` }))
					}
				}

				checkInterval = setInterval(checkSubmissions, 30 * 1000)

				const duelCollector = msg.createMessageComponentCollector({
					time: durationMin * 60 * 1000,
					filter: (btn) => btn.user.id === challenger.id || btn.user.id === opponent.id,
				})

				duelCollector.on("collect", async (btn) => {
					await btn.deferUpdate()
					if (btn.customId === "duel_give_up") {
						const winnerId = btn.user.id === challenger.id ? opponent.id : challenger.id
						await recordDuelResult(winnerId, btn.user.id)
						return finishDuel(t("give_up", { USER: `<@${btn.user.id}>`, WINNER: `<@${winnerId}>` }))
					}
					if (btn.customId === "duel_check") {
						await checkSubmissions()
					}
				})

				duelCollector.on("end", async (_, reason) => {
					if (checkInterval) clearInterval(checkInterval)
					activeDuels.delete(challenger.id)
					activeDuels.delete(opponent.id)
					if (reason === "time" && !finished) {
						await recordDuelResult(challenger.id, opponent.id, true)
						await finishDuel(t("draw", { CHALLENGER: `<@${challenger.id}>`, OPPONENT: `<@${opponent.id}>` }))
					}
				})
			})

			inviteCollector.on("end", async (_, reason) => {
				if (reason === "time") {
					await interaction.editReply({ content: t("expired"), embeds: [], components: [] }).catch(() => {})
				}
			})
		} catch (error) {
			activeDuels.delete(challenger.id)
			activeDuels.delete(opponent.id)
			console.error(`duel: ${error}`)
			await interaction.editReply({ content: bot.i18n.get(interaction, "errors.exception") }).catch(() => {})
		}
	},
}
