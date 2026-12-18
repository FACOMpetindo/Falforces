const mongoose = require("mongoose")

const guildSchema = mongoose.Schema(
	{
		_id: { type: String, required: true },
		notificationChannel: { type: String, default: null },
		notificationRole: { type: String, default: null },
		platforms: {
			type: [String],
			default: ["codeforces", "atcoder", "leetcode", "codechef"],
		},
		dailyChannel: { type: String, default: null },
	},
	{
		versionKey: false,
		timestamps: true,
	},
)

module.exports = mongoose.model("guilds", guildSchema)
