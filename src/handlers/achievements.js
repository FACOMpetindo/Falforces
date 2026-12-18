function format(number) {
	return number.toLocaleString("en-US")
}

// Helper para contar problemas únicos resolvidos dentro de um critério
function countUniqueSolved(submissions = [], predicate = () => true) {
	const solved = new Set()
	for (const s of submissions) {
		if (s.verdict === "OK" && s.problem && predicate(s)) {
			solved.add(`${s.problem.contestId}-${s.problem.index}`)
		}
	}
	return solved.size
}

const achievements = [
	{
		id: "first_blood",
		emoji: ":white_check_mark:",
		hasAchieved: (user) => (user.solvedCount ?? 0) >= 1,
		progress: (user) => `${format(user.solvedCount ?? 0)}/1`,
	},
	{
		id: "journey_begins",
		emoji: ":tada:",
		hasAchieved: (user) => (user.solvedCount ?? 0) >= 10,
		progress: (user) => `${format(user.solvedCount ?? 0)}/10`,
	},
	{
		id: "centurion",
		emoji: ":100:",
		hasAchieved: (user) => (user.solvedCount ?? 0) >= 100,
		progress: (user) => `${format(user.solvedCount ?? 0)}/100`,
	},
	{
		id: "tourist_archenemy",
		emoji: ":crown:",
		hasAchieved: (user) => (user.solvedCount ?? 0) >= 500,
		progress: (user) => `${format(user.solvedCount ?? 0)}/500`,
	},
	{
		id: "comfort_zone",
		emoji: ":green_circle:",
		hasAchieved: (user) =>
			countUniqueSolved(user.submissions, (s) => s.problem.rating && s.problem.rating <= 1000) >= 20,
		progress: (user) => {
			const count = countUniqueSolved(user.submissions, (s) => s.problem.rating && s.problem.rating <= 1000)
			return `${format(count)}/20`
		},
	},
	{
		id: "breaking_barriers",
		emoji: ":red_circle:",
		hasAchieved: (user) => (user.submissions ?? []).some((s) => s.verdict === "OK" && s.problem?.rating >= 1800),
		progress: () => false,
	},
	{
		id: "specialist_rank",
		emoji: ":blue_circle:",
		hasAchieved: (user) => (user.maxRating ?? user.rating ?? 0) >= 1400,
		progress: (user) => `${format(user.maxRating ?? user.rating ?? 0)}/1,400`,
	},
	{
		id: "expert_rank",
		emoji: ":large_blue_diamond:",
		hasAchieved: (user) => (user.maxRating ?? user.rating ?? 0) >= 1600,
		progress: (user) => `${format(user.maxRating ?? user.rating ?? 0)}/1,600`,
	},
	{
		id: "greedy_master",
		emoji: ":gear:",
		hasAchieved: (user) => (user.tags?.find((t) => t[0] === "greedy")?.[1] ?? 0) >= 30,
		progress: (user) => {
			const count = user.tags?.find((t) => t[0] === "greedy")?.[1] ?? 0
			return `${format(count)}/30`
		},
	},
	{
		id: "dp_apprentice",
		emoji: ":brain:",
		hasAchieved: (user) => (user.tags?.find((t) => t[0] === "dp")?.[1] ?? 0) >= 15,
		progress: (user) => {
			const count = user.tags?.find((t) => t[0] === "dp")?.[1] ?? 0
			return `${format(count)}/15`
		},
	},
	{
		id: "graph_explorer",
		emoji: ":spider_web:",
		hasAchieved: (user) => {
			const graphs = user.tags?.find((t) => t[0] === "graphs")?.[1] ?? 0
			const trees = user.tags?.find((t) => t[0] === "trees")?.[1] ?? 0
			return graphs + trees >= 20
		},
		progress: (user) => {
			const graphs = user.tags?.find((t) => t[0] === "graphs")?.[1] ?? 0
			const trees = user.tags?.find((t) => t[0] === "trees")?.[1] ?? 0
			return `${format(graphs + trees)}/20`
		},
	},
	{
		id: "tag_collector",
		emoji: ":world_map:",
		hasAchieved: (user) => (user.tags?.length ?? 0) >= 10,
		progress: (user) => `${format(user.tags?.length ?? 0)}/10`,
	},
	{
		id: "lucky_7",
		emoji: ":seven:",
		hasAchieved: (user) => (user.maxDaysInRow ?? 0) >= 7,
		progress: (user) => `${format(user.maxDaysInRow ?? 0)}/7`,
	},
	{
		id: "night_owl",
		emoji: ":owl:",
		hasAchieved: (user) =>
			(user.submissions ?? []).some((s) => {
				if (s.verdict !== "OK" || !s.creationTimeSeconds) return false
				// Ajusta para UTC-3 (Brasília) e verifica se foi entre 00:00 e 04:59
				const hour = new Date((s.creationTimeSeconds - 3 * 3600) * 1000).getUTCHours()
				return hour >= 0 && hour < 5
			}),
		progress: () => false,
	},
	{
		id: "first_try",
		emoji: ":dart:",
		hasAchieved: (user) => {
			const attempts = new Map()
			const acOnFirst = new Set()
			// Garante ordem cronológica das submissões
			const sorted = [...(user.submissions ?? [])].sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)
			for (const s of sorted) {
				if (!s.problem) continue
				const key = `${s.problem.contestId}-${s.problem.index}`
				const prevAttempts = attempts.get(key) ?? 0
				if (s.verdict === "OK" && prevAttempts === 0) {
					acOnFirst.add(key)
				}
				attempts.set(key, prevAttempts + 1)
			}
			return acOnFirst.size >= 10
		},
		progress: (user) => {
			const attempts = new Map()
			const acOnFirst = new Set()
			const sorted = [...(user.submissions ?? [])].sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)
			for (const s of sorted) {
				if (!s.problem) continue
				const key = `${s.problem.contestId}-${s.problem.index}`
				const prevAttempts = attempts.get(key) ?? 0
				if (s.verdict === "OK" && prevAttempts === 0) {
					acOnFirst.add(key)
				}
				attempts.set(key, prevAttempts + 1)
			}
			return `${format(acOnFirst.size)}/10`
		},
	},
	{
		id: "polyglot",
		emoji: ":globe_with_meridians:",
		hasAchieved: (user) => {
			const langs = new Set(
				(user.submissions ?? [])
					.filter((s) => s.verdict === "OK" && s.programmingLanguage && s.programmingLanguage !== "unknown")
					.map((s) => s.programmingLanguage),
			)
			return langs.size >= 3
		},
		progress: (user) => {
			const langs = new Set(
				(user.submissions ?? [])
					.filter((s) => s.verdict === "OK" && s.programmingLanguage && s.programmingLanguage !== "unknown")
					.map((s) => s.programmingLanguage),
			)
			return `${format(langs.size)}/3`
		},
	},
	{
		id: "pick_your_team",
		emoji: ":busts_in_silhouette:",
		hasAchieved: (user) => (user.friendOfCount ?? 0) >= 10,
		progress: (user) => `${format(user.friendOfCount ?? 0)}/10`,
	},
	{
		id: "where_is_my_medal",
		emoji: ":medal:",
		hasAchieved: (user) => (user.contestCount ?? 0) >= 10,
		progress: (user) => `${format(user.contestCount ?? 0)}/10`,
	},
	{
		id: "never_give_up",
		emoji: ":muscle:",
		hasAchieved: (user) => (user.triedCount ?? 0) !== 0 && user.triedCount !== user.solvedCount,
		progress: () => false,
	},
	{
		id: "community_helper",
		emoji: ":handshake:",
		hasAchieved: (user) => (user.contribution ?? 0) >= 1,
		progress: () => false,
	},
]

class Achievement {
	_achievements = new Map(achievements.map((a) => [a.id, a]))

	constructor() {
		this._achievements = new Map(achievements.map((a) => [a.id, a]))
	}

	all() {
		return this._achievements
	}

	getById(id) {
		return this._achievements.get(id) ?? null
	}

	getByName(name, i18n, locale = "pt-BR") {
		if (!i18n) return null
		return (
			Array.from(this._achievements.values()).find(
				(a) => i18n.get(locale, `achievements.${a.id}.name`)?.toLowerCase() === name.toLowerCase(),
			) ?? null
		)
	}

	hasAchievement(id, user) {
		return this._achievements.get(id)?.hasAchieved(user) ?? false
	}

	getProgress(id, user) {
		return this._achievements.get(id)?.progress(user) ?? ""
	}

	async checkAndUnlock(interaction, bot, userProfile) {
		if (!interaction || !bot || !userProfile) return []

		let discordUser = await bot.userSchema.findById(interaction.user.id)
		if (!discordUser) {
			discordUser = await bot.userSchema.create({ _id: interaction.user.id, badges: [] })
		}

		const unlockedBadges = discordUser.badges ?? []
		const newlyUnlocked = []

		for (const [id, achievement] of this._achievements) {
			if (!unlockedBadges.includes(id) && achievement.hasAchieved(userProfile)) {
				discordUser.badges.push(id)
				newlyUnlocked.push(achievement)
			}
		}

		if (newlyUnlocked.length === 0) return []

		await discordUser.save()

		const listText = newlyUnlocked
			.map((a) => `${a.emoji} **${bot.i18n.get(interaction, `achievements.${a.id}.name`)}**`)
			.join("\n")

		const embed = bot
			.createEmbed("#FFD700")
			.setTitle(bot.i18n.get(interaction, "achievements.unlocked_title"))
			.setDescription(`${interaction.user}\n\n${listText}`)

		await interaction.channel?.send({ embeds: [embed] }).catch(() => {})

		return newlyUnlocked
	}
}

module.exports = new Achievement()
