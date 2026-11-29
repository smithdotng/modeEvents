import mongoose from 'mongoose';

const UserSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email'],
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters'],
    },
    role: {
      type: String,
      enum: ['user', 'superadmin'],
      default: 'user',
    },

    /**
     * Password reset. Only the SHA-256 hash of the emailed token is kept, and
     * `select: false` keeps these fields out of every ordinary query —
     * including the one NextAuth runs on sign-in — so they cannot leak through
     * an API route that returns a user object.
     */
    resetTokenHash: { type: String, select: false },
    resetTokenExpires: { type: Date, select: false },
    resetTokenSentAt: { type: Date, select: false },
  },
  { timestamps: true }
);

// Reset links are looked up by hash, so that lookup wants an index. Sparse,
// because almost no user has a live token at any one moment.
UserSchema.index({ resetTokenHash: 1 }, { sparse: true });

export default mongoose.models.User || mongoose.model('User', UserSchema);
