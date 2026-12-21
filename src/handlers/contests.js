class Contests {
	parseCodechefDate(item) {
		if (item.contest_start_date_iso) {
			const parsed = Date.parse(item.contest_start_date_iso)
			if (!Number.isNaN(parsed)) return parsed
		}

		const raw = String(item.contest_start_date || "").trim()
		if (!raw) return NaN

		// Se já vier com Z ou offset (+/-HH:MM), parseia direto
		if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) {
			return Date.parse(raw)
		}

		// CodeChef costuma enviar em IST (UTC+5:30), ex.: "21 Dec 2026  19:00:00" ou "2026-12-21 19:00:00"
		const normalized = raw.replace(/\s+/, "T")
		const withIstOffset = Date.parse(`${normalized}+05:30`)
		if (!Number.isNaN(withIstOffset)) return withIstOffset

		return Date.parse(raw)
	}

	async getCodechef() {
		try {
			const response = await fetch(
				"https://www.codechef.com/api/list/contests/all?sort_by=START&sorting_order=asc&offset=0&mode=all",
			)
			const json = await response.json()
			const data = json.future_contests || []

			return data
				.map((item) => {
					const startTime = this.parseCodechefDate(item)
					if (Number.isNaN(startTime)) return null

					const duration = Number(item.contest_duration) * 60 * 1000
					return {
						site: "codechef",
						title: item.contest_name,
						startTime,
						duration,
						endTime: startTime + duration,
						url: "https://www.codechef.com/" + item.contest_code,
					}
				})
				.filter(Boolean)
		} catch (error) {
			console.error("CodeChef error:", error)
			return []
		}
	}

	async getCodeforces() {
		try {
			const response = await fetch("https://codeforces.com/api/contest.list")
			const json = await response.json()
			const data = json.result || []

			const contests = []
			for (const item of data) {
				if (item.phase === "FINISHED") break
				if (item.phase !== "BEFORE") continue // Ignora contests já em andamento, se quiser só upcoming

				const startTime = item.startTimeSeconds * 1000
				const duration = item.durationSeconds * 1000
				contests.push({
					site: "codeforces",
					title: item.name,
					startTime,
					duration,
					endTime: startTime + duration,
					url: "https://codeforces.com/contest/" + item.id,
				})
			}
			return contests
		} catch (error) {
			console.error("Codeforces error:", error)
			return []
		}
	}

	async getLeetcode() {
		try {
			const response = await fetch("https://leetcode.com/graphql", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					query: `{
						topTwoContests {
							title
							startTime
							duration
							titleSlug
						}
					}`,
				}),
			})
			const json = await response.json()
			const data = json.data?.topTwoContests || []

			return data.map((item) => {
				const startTime = item.startTime * 1000
				const duration = item.duration * 1000 // LeetCode retorna duration em segundos
				return {
					site: "leetcode",
					title: item.title,
					startTime,
					duration,
					endTime: startTime + duration,
					url: "https://leetcode.com/contest/" + item.titleSlug,
				}
			})
		} catch (error) {
			console.error("LeetCode error:", error)
			return []
		}
	}

	async getAtcoder() {
		try {
			const response = await fetch("https://atcoder.jp/contests/")
			const html = await response.text()

			const tableMatch = html.match(/id="contest-table-upcoming"[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)
			if (!tableMatch) return []

			const rowRegex =
				/<tr>[\s\S]*?<time[^>]*>(.*?)<\/time>[\s\S]*?<a href="(\/contests\/[^"]+)">(.*?)<\/a>[\s\S]*?<td[^>]*>(\d+:\d+)<\/td>[\s\S]*?<\/tr>/g
			const data = []
			let match

			while ((match = rowRegex.exec(tableMatch[1])) !== null) {
				const [, rawTime, href, title, rawDuration] = match
				const startTime = new Date(rawTime.trim()).getTime()
				const [hours, minutes] = rawDuration.trim().split(":").map(Number)
				const duration = (hours * 60 + minutes) * 60 * 1000

				data.push({
					site: "atcoder",
					title: title.trim(),
					startTime,
					duration,
					endTime: startTime + duration,
					url: "https://atcoder.jp" + href,
				})
			}

			return data
		} catch (error) {
			console.error("AtCoder error:", error)
			return []
		}
	}

	async upcoming() {
		const results = await Promise.all([this.getCodechef(), this.getCodeforces(), this.getLeetcode(), this.getAtcoder()])

		return results.flat().sort((a, b) => a.startTime - b.startTime)
	}
}

module.exports = new Contests()
