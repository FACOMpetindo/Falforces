const { Client, GatewayIntentBits, Collection, EmbedBuilder, ActivityType } = require("discord.js")
const { getDailyProblem, buildDailyEmbed } = require("./commands/daily.js")
const { loadEvents } = require("./handlers/events.js")
const { loadCommands } = require("./handlers/commands.js")
const I18n = require("./handlers/i18n.js")
const { msToTime } = require("./utils/functions.js")
const fs = require("fs")
const path = require("path")
const RESTART_FILE = path.join(__dirname, "restarts.json")
const TEN_MINUTES = 10 * 60 * 1000
const ONE_HOUR = 60 * 60 * 1000
const ONE_DAY = 24 * 60 * 60 * 1000
const MAX_RESTARTS = 5
const RESET_AFTER_MS = 2 * 60 * 1000

process.on("unhandledRejection", (reason) => {
	console.error("[unhandledRejection]", reason)
})

process.on("uncaughtException", (err) => {
	console.error("[uncaughtException]", err)
})

function checkRestartLimit() {
	let data = { count: 0, lastAttempt: 0 }

	if (fs.existsSync(RESTART_FILE)) {
		try {
			data = JSON.parse(fs.readFileSync(RESTART_FILE, "utf8"))
		} catch {
			data = { count: 0, lastAttempt: 0 }
		}
	}

	const now = Date.now()

	// Se já passou mais de 2 minutos desde a última tentativa, zera o contador
	if (now - data.lastAttempt > RESET_AFTER_MS) {
		data = { count: 0, lastAttempt: now }
	}

	if (data.count >= MAX_RESTARTS) {
		console.error(
			`[STOP] O bot tentou reiniciar ${data.count} vezes seguidas em menos de 2 minutos. Login bloqueado para proteger o token do Discord.`,
		)
		return false
	}

	data.count += 1
	data.lastAttempt = now
	fs.writeFileSync(RESTART_FILE, JSON.stringify(data, null, 2))
	console.log(`[Restart Guard] Tentativa de inicialização ${data.count}/${MAX_RESTARTS}`)
	return true
}

function resetRestartLimit() {
	fs.writeFileSync(RESTART_FILE, JSON.stringify({ count: 0, lastAttempt: Date.now() }, null, 2))
	console.log("[Restart Guard] Bot estável! Contador de restarts zerado.")
}

class Bot {
	achievements = require("./handlers/achievements.js")
	config = require("./config.json")
	contestsHandler = require("./handlers/contests.js")
	databaseHandler = require("./handlers/database.js")
	i18n = new I18n({ defaultLocale: "pt-BR" })
	_contests = require("./utils/json/contests.json")
	userSchema = require("./schemas/user")
	profileSchema = require("./schemas/profile")
	guildSchema = require("./schemas/guild")
	notificationSchema = require("./schemas/notification")
	scheduler = new (require("./handlers/scheduler.js"))(this)
	client = new Client({
		shards: "auto",
		intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
	})

	constructor() {
		this.client.on("error", console.error)
		this.client.once("clientReady", async () => {
			console.log("Bot online")

			this.client.events = new Collection()
			this.client.commands = new Collection()

			loadEvents(this, this.client)
			loadCommands(this, this.client)

			this.client.user.setPresence({
				status: "online",
				activities: [
					{
						type: ActivityType.Custom,
						name: "CustomStatus",
						state: `Promovendo a Programação Competitiva de forma divertida!`,
					},
				],
			})

			await this.databaseHandler.connect(process.env.MONGODB_URI)

			const contests = await this.notificationSchema.find()
			this.scheduler.loadContests(contests)

			const fetchContests = async () => {
				const everyContest = await this.contestsHandler.upcoming()

				for (const c of everyContest) {
					if (!(await this.notificationSchema.findById(c.url))) {
						c.startTime /= 1000
						c.duration /= 1000
						const contest = {
							_id: c.url,
							name: c.title,
							color:
								(c.site === "codeforces" && "#C12127") ||
								(c.site === "codechef" && "#6E3B1B") ||
								(c.site == "leetcode" && "#FFA116") ||
								(c.site == "atcoder" && "#F5F5F5"),
							data: {
								startTimeSeconds: c.startTime,
								durationSeconds: c.duration,
								url: c.url,
							},
							notificationTimes: [
								{ timestamp: c.startTime - ONE_DAY / 1000, sent: false },
								{ timestamp: c.startTime - ONE_HOUR / 1000, sent: false },
							],
						}
						await this.notificationSchema.create(contest)
						this.scheduler.addContest(contest)
					}
				}
				console.log("fetched contests")
			}

			await fetchContests()
			setInterval(fetchContests, 1000 * 60 * 60 * 3)

			let lastDailySentDate = null

			const checkDailyProblem = async () => {
				const now = new Date(Date.now() - 3 * 60 * 60 * 1000)
				const today = now.toISOString().slice(0, 10)
				const hour = now.getUTCHours()

				if (hour === 9 && lastDailySentDate !== today) {
					lastDailySentDate = today
					await this.sendDailyProblem()
				}
			}

			setInterval(checkDailyProblem, 60 * 1000)
			setTimeout(resetRestartLimit, 60 * 1000)
		})
		if (checkRestartLimit()) {
			this.client.login(process.env.TOKEN).catch((err) => {
				console.error("[Login Error]", err)
			})
		}
	}

	async editReply(interaction, { content, embeds, components }) {
		return await interaction
			.editReply({
				content,
				embeds,
				components,
			})
			.catch((err) => {
				console.error(err)
			})
	}

	async getBadges(handle) {
		const badges = []
		const contests = this._contests

		for (const contest of contests) {
			if (contest.contestants.includes(handle)) {
				badges.push(await this.client.application.emojis.fetch(contest.badge))
			}
		}

		return badges
	}

	async fetchAndMerge(user) {
		var request = await fetch(`https://codeforces.com/api/user.info?handles=${user.handle}&checkHistoricHandles=false`)

		var data = await request.json()
		Object.assign(user, data.result[0])

		const subRes = await fetch(`https://codeforces.com/api/user.status?handle=${user.handle}&from=1&count=1000000`)
		const allSubs = (await subRes.json()).result
		allSubs.sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)

		const triedProblems = new Set()
		const contests = new Set()
		const solvedProblems = new Set()
		const favoriteTags = new Map()

		var hardestSolvedRating = 0
		var hardestSolved = ``
		var languages = new Map()

		var lastDay = null
		var currentStreak = 0
		var maxDaysInRow = 0
		allSubs.forEach((submission) => {
			triedProblems.add(submission.problem.name)

			if (submission.programmingLanguage && submission.programmingLanguage !== "unknown") {
				languages.set(submission.programmingLanguage, (languages.get(submission.programmingLanguage) || 0) + 1)
			}

			if (submission.verdict === "OK") {
				solvedProblems.add(submission.problem.name)

				const day = Math.floor(submission.creationTimeSeconds / 86400)
				if (lastDay === null) {
					currentStreak = 1
				} else if (day === lastDay + 1) {
					currentStreak += 1
				} else if (day !== lastDay) {
					currentStreak = 1
				}
				lastDay = day
				maxDaysInRow = Math.max(maxDaysInRow, currentStreak)

				if (submission.problem.rating > hardestSolvedRating) {
					hardestSolved = `${submission.problem.name} | ${submission.problem.rating}`
					hardestSolvedRating = submission.problem.rating
				}

				submission.problem.tags.forEach((tag) => {
					if (favoriteTags.has(tag)) {
						favoriteTags.set(tag, favoriteTags.get(tag) + 1)
					} else {
						favoriteTags.set(tag, 1)
					}
				})
			}

			if (submission.author.participantType === "CONTESTANT") {
				contests.add(submission.contestId)
			}
		})

		user.triedCount = triedProblems.size
		user.solvedCount = solvedProblems.size
		user.hardestSolved = hardestSolved
		user.contestCount = contests.size
		user.topLanguage =
			Array.from(languages.entries())
				.sort((a, b) => b[1] - a[1])
				.map((lang) => lang[0])[0] || "Unknown"
		user.tags = Array.from(favoriteTags).sort((a, b) => b[1] - a[1])
		user.submissionCount = allSubs.length
		user.maxDaysInRow = maxDaysInRow
		const cutoff = (Math.max(...user.submissions.map((s) => s.creationTimeSeconds)) * 1000) / 1000
		const newSubs = allSubs.filter((s) => s.creationTimeSeconds > cutoff)

		if (newSubs.length) {
			user.submissions.unshift(...newSubs)
		}

		user.lastFetched = Date.now()
		await user.save()
		return user
	}

	async loadUser(handle, platform) {
		let user = await this.profileSchema.findById(`${platform}:${handle}`)

		if (user && Date.now() - user.lastFetched < TEN_MINUTES) {
			return user
		}

		var request = await fetch(`https://codeforces.com/api/user.info?handles=${handle}&checkHistoricHandles=false`)

		if (!request.ok) {
			throw new Error(`Failed to fetch user info: ${request.status} ${request.statusText}`)
		}

		if (!user) {
			user = new this.profileSchema({
				_id: `${platform}:${handle}`,
				platform,
				handle,
			})
		}

		return await this.fetchAndMerge(user)
	}

	//essa função manda lembretes para os servidores
	async sendContestReminder(contest) {
		console.log("[sendReminder] Sending reminder for contest:", contest.name)
		const guilds = await this.guildSchema.find({ notificationChannel: { $ne: null } })

		const url = contest.data.url.toLowerCase()
		const site =
			(url.includes("codeforces") && "codeforces") ||
			(url.includes("atcoder") && "atcoder") ||
			(url.includes("leetcode") && "leetcode") ||
			(url.includes("codechef") && "codechef") ||
			null

		for (const g of guilds) {
			try {
				if (site && Array.isArray(g.platforms) && !g.platforms.includes(site)) continue

				const guild = await this.client.guilds.fetch(g._id)
				const channel = await guild.channels.fetch(g.notificationChannel).catch(() => null)
				if (!channel) continue

				const embed = this.createEmbed(contest.color)
					.setTitle(contest.name)
					.setDescription(
						this.i18n.get(null, "events.contest_notification", {
							TIME: `<t:${contest.data.startTimeSeconds}:R>`,
							START: `<t:${contest.data.startTimeSeconds}:F>`,
							DURATION: msToTime(contest.data.durationSeconds * 1000),
							LINK: contest.data.url,
						}),
					)
					.setURL(contest.data.url)

				const content = g.notificationRole ? `<@&${g.notificationRole}>` : undefined
				await channel.send({ content, embeds: [embed] })
			} catch (err) {
				console.error("[sendReminder] Error:", err)
			}
		}
	}

	async sendDailyProblem() {
		const guilds = await this.guildSchema.find({ dailyChannel: { $ne: null } })
		if (guilds.length === 0) return

		const problem = await getDailyProblem()
		const embed = buildDailyEmbed(this, null, problem)

		for (const g of guilds) {
			try {
				const guild = await this.client.guilds.fetch(g._id).catch(() => null)
				if (!guild) continue

				const channel = await guild.channels.fetch(g.dailyChannel).catch(() => null)
				if (!channel) continue

				await channel.send({ embeds: [embed] })
			} catch (err) {
				console.error(`[sendDailyProblem] Error in guild ${g._id}:`, err)
			}
		}
		console.log(`[sendDailyProblem] Sent daily problem (${problem.platform}) to ${guilds.length} guild(s).`)
	}

	createEmbed(color = "Random") {
		return new EmbedBuilder().setColor(color).setFooter({ text: "by Falcão ❤️" })
	}
}

Bot = new Bot()
