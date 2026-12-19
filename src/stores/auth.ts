import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { supabase } from '../lib/supabase'
import type { User, Session } from '@supabase/supabase-js'
import type { Profile } from '../types/database'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const profile = ref<Profile | null>(null)
  const session = ref<Session | null>(null)
  const loading = ref(true)

  const isLoggedIn = computed(() => !!user.value)
  const isAdmin = computed(() => profile.value?.role === 'admin')
  const fullName = computed(
    () => profile.value?.full_name || user.value?.email?.split('@')[0] || '',
  )
  const firstName = computed(() => fullName.value.split(' ')[0])

  // Coalesce initialisation and profile requests, and discard old responses
  // after an account switch or a successful profile edit.
  let initPromise: Promise<void> | null = null
  let profileRevision = 0
  let profileRequest: {
    userId: string
    revision: number
    promise: Promise<void>
  } | null = null

  const syncSession = (nextSession: Session | null) => {
    const previousId = user.value?.id ?? null
    const nextUser = nextSession?.user ?? null
    session.value = nextSession
    user.value = nextUser

    if (previousId !== (nextUser?.id ?? null)) {
      profileRevision += 1
      profile.value = null
    }
    if (!nextUser) profile.value = null
  }

  // ── Fetch profile ─────────────────────────────────────────────
  const fetchProfile = async (): Promise<void> => {
    const userId = user.value?.id
    if (!userId) return

    const revision = profileRevision
    if (profileRequest?.userId === userId && profileRequest.revision === revision) {
      return profileRequest.promise
    }

    const promise = (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .single()

        if (error) throw error
        if (data && user.value?.id === userId && profileRevision === revision) {
          profile.value = data as Profile
        }
      } catch (error) {
        console.error('Could not load profile:', error)
      }
    })()

    const request = { userId, revision, promise }
    profileRequest = request
    try {
      await promise
    } finally {
      if (profileRequest === request) profileRequest = null
    }
  }

  // ── Init ──────────────────────────────────────────────────────
  const init = (): Promise<void> => {
    if (initPromise) return initPromise

    initPromise = (async () => {
      loading.value = true
      try {
        const { data, error } = await supabase.auth.getSession()
        if (error) throw error
        syncSession(data.session)
        if (user.value) await fetchProfile()
      } catch (error) {
        console.error('Could not initialise authentication:', error)
        syncSession(null)
      } finally {
        loading.value = false
      }

      // Important: keep this callback synchronous. Supabase may hold its
      // auth lock while notifying listeners. Awaiting a database/API call
      // here can cause that call (and later calls on the client) to hang.
      supabase.auth.onAuthStateChange((event, newSession) => {
        syncSession(newSession)

        const userId = newSession?.user.id
        if (!userId) return

        const needsProfile =
          profile.value?.id !== userId || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED'

        if (needsProfile) {
          // Run after Supabase has returned from the auth callback.
          setTimeout(() => {
            if (user.value?.id === userId) void fetchProfile()
          }, 0)
        }
      })
    })()

    return initPromise
  }

  // ── Sign up ───────────────────────────────────────────────────
  const signUp = async (
    email: string,
    password: string,
    fullName: string,
    companyName: string,
    country: string,
    phone?: string,
  ) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          company_name: companyName,
          country,
          phone: phone || '',
        },
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    })
    if (error) throw error
    return data
  }

  // ── Sign in ───────────────────────────────────────────────────
  const signIn = async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })
    if (error) throw error
    // The auth operation has now completed; profile reads are safe here.
    // LoginView navigates only after this method returns.
    syncSession(data.session)
    await fetchProfile()
    return data
  }

  // ── Sign out ──────────────────────────────────────────────────
  const signOut = async () => {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    syncSession(null)
  }

  // ── Forgot password ───────────────────────────────────────────
  const forgotPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/reset-password`,
    })
    if (error) throw error
  }

  // ── Reset password ────────────────────────────────────────────
  const resetPassword = async (newPassword: string) => {
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
    })
    if (error) throw error
    return data
  }

  // ── Update profile ────────────────────────────────────────────
  type ProfileUpdates = Partial<Pick<Profile, 'full_name' | 'company_name' | 'country' | 'phone'>>

  const updateProfile = async (updates: ProfileUpdates) => {
    const userId = user.value?.id
    if (!userId) throw new Error('Please sign in before saving your profile.')

    // A profile read started before this edit must not overwrite its result.
    const revision = ++profileRevision
    const { data, error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId)
      .select()
      .single()

    if (error) throw error
    if (user.value?.id === userId && profileRevision === revision) {
      profileRevision += 1
      profile.value = data as Profile
    }
    return data
  }

  return {
    user,
    profile,
    session,
    loading,
    isLoggedIn,
    isAdmin,
    fullName,
    firstName,
    init,
    fetchProfile,
    signUp,
    signIn,
    signOut,
    forgotPassword,
    resetPassword,
    updateProfile,
  }
})
