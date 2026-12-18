const { SlashCommandBuilder } = require("discord.js")
const crypto = require("crypto")

let cachedDaily = {
	date: null,
	problem: null,
}

function getTodayDateString() {
	const now = new Date(Date.now() - 3 * 60 * 60 * 1000) // UTC-3 (Brasília)
	return now.toISOString().slice(0, 10)
}

function getDeterministicIndex(seed, max) {
	const hash = crypto.createHash("md5").update(seed).digest("hex")
	return parseInt(hash.slice(0, 8), 16) % max
}

async function getCodeforcesDaily(today) {
	const res = await fetch("https://codeforces.com/api/problemset.problems")
	const json = await res.json()
	const filtered = json.result.problems.filter(
		(p) => p.rating && p.rating >= 800 && p.rating <= 1400 && !p.tags.includes("*special"),
	)

	const p = filtered[getDeterministicIndex(`${today}:codeforces`, filtered.length)]
	return {
		platform: "Codeforces",
		color: "#C12127",
		title: `${p.contestId}${p.index} - ${p.name}`,
		url: `https://codeforces.com/problemset/problem/${p.contestId}/${p.index}`,
		difficulty: `Rating ${p.rating}`,
		tags: p.tags,
	}
}

async function getAtcoderDaily(today) {
	const [problemsRes, modelsRes] = await Promise.all([
		fetch("https://kenkoooo.com/atcoder/resources/problems.json"),
		fetch("https://kenkoooo.com/atcoder/resources/problem-models.json"),
	])
	const problems = await problemsRes.json()
	const models = await modelsRes.json()

	const filtered = problems.filter((p) => {
		const diff = models[p.id]?.difficulty
		return diff !== undefined && diff >= 100 && diff <= 800 && p.contest_id.startsWith("abc")
	})

	const p = filtered[getDeterministicIndex(`${today}:atcoder`, filtered.length)]
	const diff = models[p.id].difficulty
	return {
		platform: "AtCoder",
		color: "#F5F5F5",
		title: p.title,
		url: `https://atcoder.jp/contests/${p.contest_id}/tasks/${p.id}`,
		difficulty: `Dificuldade ${diff}`,
		tags: [], // AtCoder não expõe tags públicas nos problemas
	}
}

async function getLeetcodeDaily(today) {
	const query = `
		query problemsetQuestionList($filters: QuestionListFilterInput) {
			problemsetQuestionList: questionList(categorySlug: "", limit: 100, skip: 0, filters: $filters) {
				questions: data {
					frontendQuestionId: questionFrontendId
					title
					titleSlug
					difficulty
					paidOnly: isPaidOnly
					topicTags { name }
				}
			}
		}
	`

	const res = await fetch("https://leetcode.com/graphql", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			query,
			variables: { filters: { difficulty: "MEDIUM" } }, // ou "EASY"
		}),
	})
	const json = await res.json()
	const questions = json.data.problemsetQuestionList.questions.filter((q) => !q.paidOnly)

	const p = questions[getDeterministicIndex(`${today}:leetcode`, questions.length)]
	return {
		platform: "LeetCode",
		color: "#FFA116",
		title: `${p.frontendQuestionId}. ${p.title}`,
		url: `https://leetcode.com/problems/${p.titleSlug}/`,
		difficulty: p.difficulty,
		tags: p.topicTags.map((t) => t.name),
	}
}

async function getCodechefDaily(today) {
	const res = await fetch(
		"https://www.codechef.com/api/list/problems/all?limit=100&page=0&start_rating=900&end_rating=1400",
	)
	const json = await res.json()
	const list = json.data || []

	if (list.length === 0) {
		throw new Error("CodeChef returned an empty problem list")
	}

	const p = list[getDeterministicIndex(`${today}:codechef`, list.length)]
	return {
		platform: "CodeChef",
		color: "#6E3B1B",
		title: `${p.code} - ${p.name}`,
		url: `https://www.codechef.com/problems/${p.code}`,
		difficulty: `Rating ${p.difficulty_rating || "900-1400"}`,
		tags: [],
	}
}

async function getDailyProblem() {
	const today = getTodayDateString()
	if (cachedDaily.date === today && cachedDaily.problem) {
		return cachedDaily.problem
	}

	const platforms = [getCodeforcesDaily, getAtcoderDaily, getLeetcodeDaily, getCodechefDaily]
	const platformIndex = getDeterministicIndex(`${today}:platform`, platforms.length)

	let problem
	try {
		problem = await platforms[platformIndex](today)
	} catch (err) {
		console.error("Falha na plataforma sorteada, usando fallback Codeforces:", err)
		problem = await getCodeforcesDaily(today)
	}

	cachedDaily = { date: today, problem }
	return problem
}

function buildDailyEmbed(bot, interaction, problem) {
	const tagsText = problem.tags.length > 0 ? `||${problem.tags.join(", ")}||` : "—"

	return bot
		.createEmbed(problem.color)
		.setTitle(bot.i18n.get(interaction, "commands.daily.embed.title", { PLATFORM: problem.platform }))
		.setDescription(`**[${problem.title}](${problem.url})**`)
		.addFields(
			{
				name: bot.i18n.get(interaction, "commands.daily.embed.field_platform"),
				value: problem.platform,
				inline: true,
			},
			{
				name: bot.i18n.get(interaction, "commands.daily.embed.field_difficulty"),
				value: problem.difficulty,
				inline: true,
			},
			{
				name: bot.i18n.get(interaction, "commands.daily.embed.field_tags"),
				value: tagsText,
				inline: true,
			},
		)
}

module.exports = {
	getDailyProblem,
	buildDailyEmbed,
	data: new SlashCommandBuilder()
		.setName("daily")
		.setNameLocalizations({
			"pt-BR": "diario",
			"es-ES": "diario",
		})
		.setDescription("Shows the problem of the day")
		.setDescriptionLocalizations({
			"pt-BR": "Mostra o problema do dia",
			"es-ES": "Muestra el problema del día",
		}),

	execute: async ({ interaction, bot }) => {
		try {
			await interaction.deferReply().catch(() => {})
			const problem = await getDailyProblem()
			const embed = buildDailyEmbed(bot, interaction, problem)
			await interaction.editReply({ embeds: [embed] })
		} catch (error) {
			console.error(`daily: ${error}`)
			await interaction.editReply({
				content: bot.i18n.get(interaction, "errors.exception"),
			})
		}
	},
}
