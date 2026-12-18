const DEFAULT_TIMEOUT_MS = 5000
const USER_AGENT = "FACOMpetindo-DiscordBot/1.0 (+https://github.com/FACOMpetindo)"

function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)

	return fetch(url, {
		...options,
		signal: controller.signal,
		headers: {
			"User-Agent": USER_AGENT,
			Accept: "application/json",
			...(options.headers || {}),
		},
	}).finally(() => clearTimeout(timer))
}

function sanitizeHandle(rawHandle) {
	if (typeof rawHandle !== "string") return ""
	return rawHandle.trim().replace(/^@+/, "")
}

async function validateCodeforces(handle) {
	const url = `https://codeforces.com/api/user.info?handles=${encodeURIComponent(handle)}`
	const res = await fetchWithTimeout(url)

	if (res.status === 429) {
		return { valid: false, reason: "network_error" }
	}

	const data = await res.json().catch(() => null)
	if (!data) {
		return { valid: false, reason: "network_error" }
	}

	if (!res.ok || data?.status !== "OK" || !Array.isArray(data.result) || data.result.length === 0) {
		return { valid: false, reason: "not_found" }
	}

	const user = data.result[0]
	return {
		valid: true,
		normalizedHandle: user.handle || handle,
		meta: {
			rating: user.rating ?? null,
			rank: user.rank ?? null,
		},
	}
}

async function verifyCodeforcesToken(handle, token) {
	const sanitized = sanitizeHandle(handle)
	if (!sanitized || !token) return { ok: false, reason: "invalid_format" }

	const url = `https://codeforces.com/api/user.info?handles=${encodeURIComponent(sanitized)}`

	try {
		const res = await fetchWithTimeout(url)

		if (res.status === 429) {
			return { ok: false, reason: "network_error" }
		}

		const data = await res.json().catch(() => null)
		if (!data) {
			return { ok: false, reason: "network_error" }
		}

		if (!res.ok || data?.status !== "OK" || !Array.isArray(data.result) || data.result.length === 0) {
			return { ok: false, reason: "not_found" }
		}

		const user = data.result[0]
		const haystack = `${user.firstName || ""} ${user.lastName || ""} ${user.organization || ""}`

		return {
			ok: haystack.includes(token),
			reason: "token_mismatch",
			normalizedHandle: user.handle || sanitized,
			meta: {
				rating: user.rating ?? null,
				rank: user.rank ?? null,
			},
		}
	} catch (err) {
		const reason = err?.name === "AbortError" ? "timeout" : "network_error"
		return { ok: false, reason }
	}
}

const VALIDATORS = {
	codeforces: validateCodeforces,
}

const HANDLE_PATTERNS = {
	codeforces: /^[a-zA-Z0-9._-]{3,24}$/,
}

async function validateHandle(platform, rawHandle) {
	const validator = VALIDATORS[platform]
	if (!validator) {
		return { valid: false, reason: "unsupported_platform" }
	}

	const handle = sanitizeHandle(rawHandle)
	if (!handle || !HANDLE_PATTERNS[platform].test(handle)) {
		return { valid: false, reason: "invalid_format" }
	}

	try {
		const result = await validator(handle)
		if (!result.valid) {
			return { valid: false, reason: result.reason || "not_found" }
		}
		return result
	} catch (err) {
		const reason = err?.name === "AbortError" ? "timeout" : "network_error"
		return { valid: false, reason }
	}
}

module.exports = {
	validateHandle,
	verifyCodeforcesToken,
	sanitizeHandle,
}
