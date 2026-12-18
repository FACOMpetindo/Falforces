const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require("discord.js")
const User = require("../schemas/user")
const Profile = require("../schemas/profile")

const PAGE_SIZE = 10
const SYNC_TTL_MS = 30 * 60 * 1000 // 30 minutos
const FETCH_TIMEOUT_MS = 8000
const CONCURRENCY_LIMIT = 3

function getIsoWeekBounds(date = new Date()) {
	const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
	const dayNum = d.getUTCDay() || 7
	d.setUTCDate(d.getUTCDate() + 4 - dayNum)
	const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
	const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7)
	const weekKey = `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`

	const monday = new Date(d)
	monday.setUTCDate(d.getUTCDate() - 3)
	const startSec = Math.floor(monday.getTime() / 1000)
	const endSec = startSec + 7 * 24 * 60 * 60

	return { weekKey, startSec, endSec }
}

async function fetchJsonWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)
	try {
		const res = await fetch(url, { signal: controller.signal })
		return await res.json()
	} finally {
		clearTimeout(timer)
	}
}

async function countWeeklySolved(handle, startSec, endSec) {
	const url = `https://codeforces.com/api/user.status?handle=${encodeURIComponent(handle)}&from=1&count=500`
	const json = await fetchJsonWithTimeout(url)
	if (json.status !== "OK" || !Array.isArray(json.result)) return null

	const solvedIds = new Set()
	for (const sub of json.result) {
		if (sub.verdict !== "OK") continue
		const ts = sub.creationTimeSeconds
		if (typeof ts !== "number") continue
		if (ts < startSec) break // submissões vêm em ordem decrescente
		if (ts < endSec && sub.problem) {
			solvedIds.add(`${sub.problem.contestId ?? ""}:${sub.problem.index ?? sub.problem.name}`)
		}
	}
	return solvedIds.size
}

async function runWithConcurrency(items, limit, worker) {
	const queue = [...items]
	const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
		while (queue.length > 0) {
			const item = queue.shift()
			if (!item) return
			await worker(item)
		}
	})
	await Promise.all(runners)
}

async function syncWeeklyProfiles(profiles, now = new Date()) {
	const { weekKey, startSec, endSec } = getIsoWeekBounds(now)
	const stale = profiles.filter((p) => {
		if (!p.handle) return false
		const lastSync = p.lastSyncAt ? new Date(p.lastSyncAt).getTime() : 0
		const expired = now.getTime() - lastSync >= SYNC_TTL_MS
		const weekMismatch = p.weeklyWeekKey !== weekKey
		return expired || weekMismatch
	})

	if (stale.length === 0) return

	await runWithConcurrency(stale, CONCURRENCY_LIMIT, async (profile) => {
		try {
			const solved = await countWeeklySolved(profile.handle, startSec, endSec)
			if (solved === null) return

			profile.weeklySolved = solved
			profile.weeklyWeekKey = weekKey
			profile.lastSyncAt = now

			await Profile.updateOne(
				{ _id: profile._id },
				{
					$set: {
						weeklySolved: solved,
						weeklyWeekKey: weekKey,
						lastSyncAt: now,
					},
				},
			)
		} catch {
			// Ignora erro pontual de um handle para não derrubar o ranking inteiro
		}
	})
}

function medalForIndex(index) {
	if (index === 0) return "🥇"
	if (index === 1) return "🥈"
	if (index === 2) return "🥉"
	return `\`#${index + 1}\``
}

async function fetchGuildMemberIds(guild) {
	// Usa o cache quando já populado para não fazer fetch desnecessário na API do Discord
	if (guild.members.cache.size >= guild.memberCount) {
		return new Set(guild.members.cache.keys())
	}
	try {
		const members = await guild.members.fetch({ time: 5000 })
		return new Set(members.keys())
	} catch {
		return new Set(guild.members.cache.keys())
	}
}

async function getRankingEntries(guild, type) {
	const memberIds = await fetchGuildMemberIds(guild)
	const ids = [...memberIds]
	if (ids.length === 0) return []

	const users = await User.find({ _id: { $in: ids } }).lean()
	if (users.length === 0) return []

	if (type === "duels") {
		return users
			.map((u) => ({
				discordId: u._id,
				handle: u.handles?.codeforces || null,
				wins: u.stats?.duel?.wins || 0,
				losses: u.stats?.duel?.losses || 0,
				draws: u.stats?.duel?.draws || 0,
			}))
			.filter((e) => e.wins > 0 || e.losses > 0 || e.draws > 0)
			.sort((a, b) => b.wins - a.wins || a.losses - b.losses)
	}

	const userMap = new Map(users.map((u) => [u._id, u]))
	const profiles = await Profile.find({
		discordId: { $in: [...userMap.keys()] },
		platform: "codeforces",
	}).lean()

	if (type === "rating") {
		return profiles
			.map((p) => {
				const u = userMap.get(p.discordId)
				return {
					discordId: p.discordId,
					handle: p.handle || u?.handles?.codeforces,
					rating: p.rating ?? 0,
					maxRating: p.maxRating ?? p.rating ?? 0,
				}
			})
			.filter((e) => e.rating > 0)
			.sort((a, b) => b.rating - a.rating || b.maxRating - a.maxRating)
	}

	// type === "weekly"
	await syncWeeklyProfiles(profiles)
	const { weekKey: currentWeek } = getIsoWeekBounds()
	return profiles
		.map((p) => {
			const u = userMap.get(p.discordId)
			const solved = p.weeklyWeekKey === currentWeek ? p.weeklySolved || 0 : 0
			return {
				discordId: p.discordId,
				handle: p.handle || u?.handles?.codeforces,
				solved,
			}
		})
		.filter((e) => e.solved > 0)
		.sort((a, b) => b.solved - a.solved)
}

function buildRankingEmbed(bot, interaction, entries, type, page) {
	const t = (key, vars) => bot.i18n.get(interaction, `commands.ranking.${key}`, vars)
	const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE))
	const safePage = Math.max(0, Math.min(page, totalPages - 1))
	const slice = entries.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

	const colors = {
		rating: "#C12127",
		weekly: "#2ECC71",
		duels: "#FFA116",
	}

	const lines = slice.map((entry, idx) => {
		const globalIndex = safePage * PAGE_SIZE + idx
		const medal = medalForIndex(globalIndex)
		const handlePart = entry.handle ? ` (\`${entry.handle}\`)` : ""

		if (type === "rating") {
			return `${medal} <@${entry.discordId}>${handlePart} — **${entry.rating}** *(max ${entry.maxRating})*`
		}
		if (type === "weekly") {
			return `${medal} <@${entry.discordId}>${handlePart} — **${entry.solved}**`
		}
		// duels
		return `${medal} <@${entry.discordId}>${handlePart} — **${entry.wins}V** / ${entry.losses}D / ${entry.draws}E`
	})

	const authorPos = entries.findIndex((e) => e.discordId === interaction.user.id)
	const footerText =
		authorPos >= 0
			? t("footer_with_pos", { PAGE: safePage + 1, TOTAL: totalPages, POS: authorPos + 1 })
			: t("footer_no_pos", { PAGE: safePage + 1, TOTAL: totalPages })

	return bot
		.createEmbed(colors[type] || "#5865F2")
		.setTitle(t(`title_${type}`))
		.setDescription(lines.join("\n") || t("empty"))
		.setFooter({ text: footerText })
}

function buildNavRow(bot, interaction, page, totalPages, disabled = false) {
	const t = (key) => bot.i18n.get(interaction, `commands.ranking.${key}`)
	return new ActionRowBuilder().addComponents(
		new ButtonBuilder()
			.setCustomId("ranking_prev")
			.setLabel(t("btn_prev"))
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(disabled || page <= 0),
		new ButtonBuilder()
			.setCustomId("ranking_next")
			.setLabel(t("btn_next"))
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(disabled || page >= totalPages - 1),
	)
}

module.exports = {
	getIsoWeekBounds,
	data: new SlashCommandBuilder()
		.setName("ranking")
		.setNameLocalizations({
			"pt-BR": "ranking",
			"es-ES": "ranking",
		})
		.setDescription("Shows the server competitive programming leaderboard")
		.setDescriptionLocalizations({
			"pt-BR": "Mostra o ranking de programação competitiva do servidor",
			"es-ES": "Muestra el ranking de programación competitiva del servidor",
		})
		.addStringOption((opt) =>
			opt
				.setName("type")
				.setNameLocalizations({ "pt-BR": "tipo", "es-ES": "tipo" })
				.setDescription("Leaderboard category")
				.setDescriptionLocalizations({
					"pt-BR": "Categoria do ranking",
					"es-ES": "Categoría del ranking",
				})
				.setRequired(true)
				.addChoices(
					{
						name: "Codeforces Rating",
						name_localizations: { "pt-BR": "Rating no Codeforces", "es-ES": "Rating en Codeforces" },
						value: "rating",
					},
					{
						name: "Solved this week",
						name_localizations: { "pt-BR": "Resolvidos na semana", "es-ES": "Resueltos esta semana" },
						value: "weekly",
					},
					{
						name: "Duel wins",
						name_localizations: { "pt-BR": "Vitórias em duelo", "es-ES": "Victorias en duelo" },
						value: "duels",
					},
				),
		),

	execute: async ({ interaction, bot }) => {
		const t = (key, vars) => bot.i18n.get(interaction, `commands.ranking.${key}`, vars)

		if (!interaction.guild) {
			return interaction.reply({
				content: bot.i18n.get(interaction, "errors.guild_only"),
				flags: MessageFlags.Ephemeral,
			})
		}

		const type = interaction.options.getString("type")

		await interaction.deferReply()

		const entries = await getRankingEntries(interaction.guild, type)
		if (entries.length === 0) {
			return interaction.editReply({ content: t("empty") })
		}

		let page = 0
		const totalPages = Math.ceil(entries.length / PAGE_SIZE)

		const msg = await interaction.editReply({
			embeds: [buildRankingEmbed(bot, interaction, entries, type, page)],
			components: totalPages > 1 ? [buildNavRow(bot, interaction, page, totalPages)] : [],
		})

		if (totalPages <= 1) return

		const collector = msg.createMessageComponentCollector({
			time: 2 * 60 * 1000,
			filter: (i) => i.user.id === interaction.user.id,
		})

		collector.on("collect", async (i) => {
			if (i.customId === "ranking_prev" && page > 0) page--
			if (i.customId === "ranking_next" && page < totalPages - 1) page++

			await i.update({
				embeds: [buildRankingEmbed(bot, interaction, entries, type, page)],
				components: [buildNavRow(bot, interaction, page, totalPages)],
			})
		})

		collector.on("end", async () => {
			await interaction
				.editReply({ components: [buildNavRow(bot, interaction, page, totalPages, true)] })
				.catch(() => {})
		})
	},
}
