const mongoose = require("mongoose")

const userSchema = mongoose.Schema(
	{
		_id: { type: String, required: true },
		profiles: [{ type: String, ref: "profiles" }],
		handles: {
			codeforces: { type: String, trim: true, default: null },
			atcoder: { type: String, trim: true, default: null },
			leetcode: { type: String, trim: true, default: null },
			codechef: { type: String, trim: true, default: null },
		},
		verified: {
			codeforces: { type: Boolean, default: false },
			atcoder: { type: Boolean, default: false },
			leetcode: { type: Boolean, default: false },
			codechef: { type: Boolean, default: false },
		},
		linkedAt: { type: Date, default: null },
		stats: {
			duel: {
				wins: { type: Number, default: 0 },
				losses: { type: Number, default: 0 },
				draws: { type: Number, default: 0 },
				lastDuelAt: { type: Date, default: null },
			},
		},
	},
	{
		versionKey: false,
		timestamps: true,
	},
)

module.exports = mongoose.model("users", userSchema)
