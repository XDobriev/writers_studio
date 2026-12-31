// Сгенерировано Supabase (mcp generate_typescript_types, project joaxeoavjvlqmtlepkrr).
// Источник истины для формы таблиц/RPC. Не редактировать вручную — перегенерировать при изменении схемы.
// Ручные доменные типы (Character, Note, …) выводятся из этих Row через Omit&override, чтобы миграционный
// drift ломал сборку, а union-сужения (role/type/kind/style) сохранялись.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      admin_audit_log: {
        Row: {
          action: string
          admin_email: string
          admin_id: string
          created_at: string
          id: string
          payload: Json | null
          target_user_id: string | null
        }
        Insert: {
          action: string
          admin_email: string
          admin_id: string
          created_at?: string
          id?: string
          payload?: Json | null
          target_user_id?: string | null
        }
        Update: {
          action?: string
          admin_email?: string
          admin_id?: string
          created_at?: string
          id?: string
          payload?: Json | null
          target_user_id?: string | null
        }
        Relationships: []
      }
      app_config: {
        Row: {
          key: string
          value: string
        }
        Insert: {
          key: string
          value: string
        }
        Update: {
          key?: string
          value?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          value: string
        }
        Insert: {
          key: string
          value: string
        }
        Update: {
          key?: string
          value?: string
        }
        Relationships: []
      }
      book_collaborators: {
        Row: {
          book_id: string
          created_at: string
          invited_by: string | null
          role: string
          user_id: string
        }
        Insert: {
          book_id: string
          created_at?: string
          invited_by?: string | null
          role: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          invited_by?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_collaborators_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      book_plans: {
        Row: {
          book_id: string
          content: string
          id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          book_id: string
          content?: string
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          content?: string
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_plans_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: true
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      books: {
        Row: {
          author: string | null
          cover: string | null
          created_at: string
          daily_goal: number
          genre: string | null
          genres: string[] | null
          goal: number
          id: string
          imported_words: number
          is_sample: boolean
          map_bg_url: string | null
          map_template: string | null
          series_id: string | null
          series_order: number | null
          share_token: string | null
          title: string
          updated_at: string
          user_id: string
          words: number
        }
        Insert: {
          author?: string | null
          cover?: string | null
          created_at?: string
          daily_goal?: number
          genre?: string | null
          genres?: string[] | null
          goal?: number
          id?: string
          imported_words?: number
          is_sample?: boolean
          map_bg_url?: string | null
          map_template?: string | null
          series_id?: string | null
          series_order?: number | null
          share_token?: string | null
          title: string
          updated_at?: string
          user_id: string
          words?: number
        }
        Update: {
          author?: string | null
          cover?: string | null
          created_at?: string
          daily_goal?: number
          genre?: string | null
          genres?: string[] | null
          goal?: number
          id?: string
          imported_words?: number
          is_sample?: boolean
          map_bg_url?: string | null
          map_template?: string | null
          series_id?: string | null
          series_order?: number | null
          share_token?: string | null
          title?: string
          updated_at?: string
          user_id?: string
          words?: number
        }
        Relationships: [
          {
            foreignKeyName: "books_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "series"
            referencedColumns: ["id"]
          },
        ]
      }
      cancellation_reasons: {
        Row: {
          comment: string | null
          created_at: string
          id: string
          plan: string | null
          reason: string
          user_id: string | null
        }
        Insert: {
          comment?: string | null
          created_at?: string
          id?: string
          plan?: string | null
          reason: string
          user_id?: string | null
        }
        Update: {
          comment?: string | null
          created_at?: string
          id?: string
          plan?: string | null
          reason?: string
          user_id?: string | null
        }
        Relationships: []
      }
      chapter_characters: {
        Row: {
          auto_detected: boolean
          book_id: string
          chapter_id: string
          character_id: string
          created_at: string
          id: string
          is_pov: boolean
          manually_added: boolean
          user_id: string
        }
        Insert: {
          auto_detected?: boolean
          book_id: string
          chapter_id: string
          character_id: string
          created_at?: string
          id?: string
          is_pov?: boolean
          manually_added?: boolean
          user_id: string
        }
        Update: {
          auto_detected?: boolean
          book_id?: string
          chapter_id?: string
          character_id?: string
          created_at?: string
          id?: string
          is_pov?: boolean
          manually_added?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chapter_characters_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chapter_characters_chapter_id_fkey"
            columns: ["chapter_id"]
            isOneToOne: false
            referencedRelation: "chapters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chapter_characters_character_id_fkey"
            columns: ["character_id"]
            isOneToOne: false
            referencedRelation: "characters"
            referencedColumns: ["id"]
          },
        ]
      }
      chapter_versions: {
        Row: {
          chapter_id: string
          content: string
          content_hash: string | null
          created_at: string
          from_coauthor: boolean
          id: string
          label: string | null
          trigger: string
          user_id: string
          word_count: number | null
        }
        Insert: {
          chapter_id: string
          content: string
          content_hash?: string | null
          created_at?: string
          from_coauthor?: boolean
          id?: string
          label?: string | null
          trigger: string
          user_id: string
          word_count?: number | null
        }
        Update: {
          chapter_id?: string
          content?: string
          content_hash?: string | null
          created_at?: string
          from_coauthor?: boolean
          id?: string
          label?: string | null
          trigger?: string
          user_id?: string
          word_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "chapter_versions_chapter_id_fkey"
            columns: ["chapter_id"]
            isOneToOne: false
            referencedRelation: "chapters"
            referencedColumns: ["id"]
          },
        ]
      }
      chapters: {
        Row: {
          book_id: string
          content: string
          created_at: string
          id: string
          position: number
          status: string
          synopsis: string
          title: string
          updated_at: string
          user_id: string
          words: number
        }
        Insert: {
          book_id: string
          content?: string
          created_at?: string
          id?: string
          position?: number
          status?: string
          synopsis?: string
          title?: string
          updated_at?: string
          user_id: string
          words?: number
        }
        Update: {
          book_id?: string
          content?: string
          created_at?: string
          id?: string
          position?: number
          status?: string
          synopsis?: string
          title?: string
          updated_at?: string
          user_id?: string
          words?: number
        }
        Relationships: [
          {
            foreignKeyName: "chapters_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      character_relations: {
        Row: {
          book_id: string
          created_at: string
          from_character_id: string
          id: string
          label: string
          to_character_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          book_id: string
          created_at?: string
          from_character_id: string
          id?: string
          label?: string
          to_character_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          from_character_id?: string
          id?: string
          label?: string
          to_character_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "character_relations_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "character_relations_from_character_id_fkey"
            columns: ["from_character_id"]
            isOneToOne: false
            referencedRelation: "characters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "character_relations_to_character_id_fkey"
            columns: ["to_character_id"]
            isOneToOne: false
            referencedRelation: "characters"
            referencedColumns: ["id"]
          },
        ]
      }
      character_relationships: {
        Row: {
          book_id: string
          char_a_id: string
          char_b_id: string
          created_at: string
          id: string
          is_secret: boolean
          label_a: string
          label_b: string
          updated_at: string
          user_id: string
        }
        Insert: {
          book_id: string
          char_a_id: string
          char_b_id: string
          created_at?: string
          id?: string
          is_secret?: boolean
          label_a?: string
          label_b?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          char_a_id?: string
          char_b_id?: string
          created_at?: string
          id?: string
          is_secret?: boolean
          label_a?: string
          label_b?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "character_relationships_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "character_relationships_char_a_id_fkey"
            columns: ["char_a_id"]
            isOneToOne: false
            referencedRelation: "characters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "character_relationships_char_b_id_fkey"
            columns: ["char_b_id"]
            isOneToOne: false
            referencedRelation: "characters"
            referencedColumns: ["id"]
          },
        ]
      }
      character_relationship_events: {
        Row: {
          id: string
          book_id: string
          user_id: string
          relationship_id: string
          chapter_id: string | null
          chapter_title: string
          label_a: string
          label_b: string
          is_secret: boolean
          note: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          book_id: string
          user_id: string
          relationship_id: string
          chapter_id?: string | null
          chapter_title?: string
          label_a?: string
          label_b?: string
          is_secret?: boolean
          note?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          book_id?: string
          user_id?: string
          relationship_id?: string
          chapter_id?: string | null
          chapter_title?: string
          label_a?: string
          label_b?: string
          is_secret?: boolean
          note?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "character_relationship_events_relationship_id_fkey"; columns: ["relationship_id"]; isOneToOne: false; referencedRelation: "character_relationships"; referencedColumns: ["id"] },
          { foreignKeyName: "character_relationship_events_chapter_id_fkey"; columns: ["chapter_id"]; isOneToOne: false; referencedRelation: "chapters"; referencedColumns: ["id"] },
          { foreignKeyName: "character_relationship_events_book_id_fkey"; columns: ["book_id"]; isOneToOne: false; referencedRelation: "books"; referencedColumns: ["id"] },
        ]
      }
      characters: {
        Row: {
          age: number | null
          aliases: string[]
          appearance: string
          avatar_url: string | null
          backstory: string
          book_id: string
          created_at: string
          exterior_life: string
          gap: string
          id: string
          interior_life: string
          name: string
          notes: string
          personality: string
          position: number
          quote: string
          role: string
          updated_at: string
          user_id: string
        }
        Insert: {
          age?: number | null
          aliases?: string[]
          appearance?: string
          avatar_url?: string | null
          backstory?: string
          book_id: string
          created_at?: string
          exterior_life?: string
          gap?: string
          id?: string
          interior_life?: string
          name?: string
          notes?: string
          personality?: string
          position?: number
          quote?: string
          role?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          age?: number | null
          aliases?: string[]
          appearance?: string
          avatar_url?: string | null
          backstory?: string
          book_id?: string
          created_at?: string
          exterior_life?: string
          gap?: string
          id?: string
          interior_life?: string
          name?: string
          notes?: string
          personality?: string
          position?: number
          quote?: string
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "characters_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      draft_scenes: {
        Row: {
          book_id: string
          content: string
          created_at: string
          id: string
          position: number
          title: string
          updated_at: string
          user_id: string
          words: number
        }
        Insert: {
          book_id: string
          content?: string
          created_at?: string
          id?: string
          position?: number
          title?: string
          updated_at?: string
          user_id: string
          words?: number
        }
        Update: {
          book_id?: string
          content?: string
          created_at?: string
          id?: string
          position?: number
          title?: string
          updated_at?: string
          user_id?: string
          words?: number
        }
        Relationships: [
          {
            foreignKeyName: "draft_scenes_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      encyclopedia_articles: {
        Row: {
          aliases: string[]
          body: string
          book_id: string
          category: string | null
          created_at: string
          id: string
          match_lowercase: boolean
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          aliases?: string[]
          body?: string
          book_id: string
          category?: string | null
          created_at?: string
          id?: string
          match_lowercase?: boolean
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          aliases?: string[]
          body?: string
          book_id?: string
          category?: string | null
          created_at?: string
          id?: string
          match_lowercase?: boolean
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "encyclopedia_articles_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      feature_flags: {
        Row: {
          description: string | null
          enabled: boolean
          key: string
          updated_at: string
        }
        Insert: {
          description?: string | null
          enabled?: boolean
          key: string
          updated_at?: string
        }
        Update: {
          description?: string | null
          enabled?: boolean
          key?: string
          updated_at?: string
        }
        Relationships: []
      }
      location_connections: {
        Row: {
          book_id: string
          created_at: string
          from_id: string
          id: string
          label: string
          style: string
          to_id: string
          user_id: string
        }
        Insert: {
          book_id: string
          created_at?: string
          from_id: string
          id?: string
          label?: string
          style?: string
          to_id: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          from_id?: string
          id?: string
          label?: string
          style?: string
          to_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "location_connections_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "location_connections_from_id_fkey"
            columns: ["from_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "location_connections_to_id_fkey"
            columns: ["to_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      locations: {
        Row: {
          book_id: string
          created_at: string
          description: string
          id: string
          name: string
          position: number
          role: string
          size: number
          type: string
          updated_at: string
          user_id: string
          x: number | null
          y: number | null
        }
        Insert: {
          book_id: string
          created_at?: string
          description?: string
          id?: string
          name?: string
          position?: number
          role?: string
          size?: number
          type?: string
          updated_at?: string
          user_id: string
          x?: number | null
          y?: number | null
        }
        Update: {
          book_id?: string
          created_at?: string
          description?: string
          id?: string
          name?: string
          position?: number
          role?: string
          size?: number
          type?: string
          updated_at?: string
          user_id?: string
          x?: number | null
          y?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "locations_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      map_stamps: {
        Row: {
          book_id: string
          created_at: string
          id: string
          size: number
          type: string
          user_id: string
          x: number
          y: number
        }
        Insert: {
          book_id: string
          created_at?: string
          id?: string
          size?: number
          type: string
          user_id: string
          x: number
          y: number
        }
        Update: {
          book_id?: string
          created_at?: string
          id?: string
          size?: number
          type?: string
          user_id?: string
          x?: number
          y?: number
        }
        Relationships: [
          {
            foreignKeyName: "map_stamps_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      notes: {
        Row: {
          book_id: string
          chapter_id: string | null
          created_at: string
          custom_color: string | null
          custom_label: string | null
          id: string
          kind: string
          position: number
          text: string
          updated_at: string
          user_id: string
        }
        Insert: {
          book_id: string
          chapter_id?: string | null
          created_at?: string
          custom_color?: string | null
          custom_label?: string | null
          id?: string
          kind?: string
          position?: number
          text?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          chapter_id?: string | null
          created_at?: string
          custom_color?: string | null
          custom_label?: string | null
          id?: string
          kind?: string
          position?: number
          text?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_chapter_id_fkey"
            columns: ["chapter_id"]
            isOneToOne: false
            referencedRelation: "chapters"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          manual_refund_required: boolean
          amount: number
          confirmed_at: string | null
          duplicate_reason: string | null
          for_expiry: string | null
          id: string
          inv_id: string
          op_key: string | null
          paid_at: string
          plan: string
          pro_expires_after: string | null
          pro_expires_before: string | null
          pro_interval_before: string | null
          recurring: boolean | null
          recurring_checked_at: string | null
          refund_checked_at: string | null
          refund_claimed_expiry: string | null
          refund_claimed_mandate: string | null
          refund_finalized_at: string | null
          refund_request_id: string | null
          refund_review_reason: string | null
          refunded_at: string | null
          retry_safe_at: string | null
          source: string
          user_id: string | null
        }
        Insert: {
          manual_refund_required?: boolean
          amount?: number
          confirmed_at?: string | null
          duplicate_reason?: string | null
          for_expiry?: string | null
          id?: string
          inv_id: string
          op_key?: string | null
          paid_at?: string
          plan?: string
          pro_expires_after?: string | null
          pro_expires_before?: string | null
          pro_interval_before?: string | null
          recurring?: boolean | null
          recurring_checked_at?: string | null
          refund_checked_at?: string | null
          refund_claimed_expiry?: string | null
          refund_claimed_mandate?: string | null
          refund_finalized_at?: string | null
          refund_request_id?: string | null
          refund_review_reason?: string | null
          refunded_at?: string | null
          retry_safe_at?: string | null
          source?: string
          user_id?: string | null
        }
        Update: {
          manual_refund_required?: boolean
          amount?: number
          confirmed_at?: string | null
          duplicate_reason?: string | null
          for_expiry?: string | null
          id?: string
          inv_id?: string
          op_key?: string | null
          paid_at?: string
          plan?: string
          pro_expires_after?: string | null
          pro_expires_before?: string | null
          pro_interval_before?: string | null
          recurring?: boolean | null
          recurring_checked_at?: string | null
          refund_checked_at?: string | null
          refund_claimed_expiry?: string | null
          refund_claimed_mandate?: string | null
          refund_finalized_at?: string | null
          refund_request_id?: string | null
          refund_review_reason?: string | null
          refunded_at?: string | null
          retry_safe_at?: string | null
          source?: string
          user_id?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          annual_renewal_amount: number | null
          annual_renewal_at: string | null
          avatar_url: string | null
          billing_attempts: number
          billing_email: string | null
          billing_failure_notified_for: string | null
          cancel_at_period_end: boolean
          checklist_dismissed_at: string | null
          created_at: string
          contact_email: string | null
          contact_email_pending: string | null
          display_name: string | null
          first_export_at: string | null
          grandfathered: boolean
          is_test: boolean
          last_billed_at: string | null
          last_billed_expiry: string | null
          letters_answered_at: string | null
          marketing_consent: boolean
          marketing_consent_at: string | null
          offers_consent: boolean
          onboarded_at: string | null
          paused_for_expiry: string | null
          paused_until: string | null
          pd_consent_at: string | null
          pd_consent_revision: string | null
          plan: string
          plan_expires_at: string | null
          plan_interval: string
          recurring_inv_id: string | null
          renewal_reminder_sent_for: string | null
          retention_email_sent_at: string | null
          signup_source: Json | null
          trial_ends_at: string | null
          trial_source: string | null
          trial_started_at: string | null
          trial_used: boolean
          unsubscribe_token: string
          updated_at: string
          user_dictionary: string[] | null
          user_id: string
        }
        Insert: {
          annual_renewal_amount?: number | null
          annual_renewal_at?: string | null
          avatar_url?: string | null
          billing_attempts?: number
          billing_email?: string | null
          billing_failure_notified_for?: string | null
          cancel_at_period_end?: boolean
          checklist_dismissed_at?: string | null
          created_at?: string
          contact_email?: string | null
          contact_email_pending?: string | null
          display_name?: string | null
          first_export_at?: string | null
          grandfathered?: boolean
          is_test?: boolean
          last_billed_at?: string | null
          last_billed_expiry?: string | null
          letters_answered_at?: string | null
          marketing_consent?: boolean
          marketing_consent_at?: string | null
          offers_consent?: boolean
          onboarded_at?: string | null
          paused_for_expiry?: string | null
          paused_until?: string | null
          pd_consent_at?: string | null
          pd_consent_revision?: string | null
          plan?: string
          plan_expires_at?: string | null
          plan_interval?: string
          recurring_inv_id?: string | null
          renewal_reminder_sent_for?: string | null
          retention_email_sent_at?: string | null
          signup_source?: Json | null
          trial_ends_at?: string | null
          trial_source?: string | null
          trial_started_at?: string | null
          trial_used?: boolean
          unsubscribe_token?: string
          updated_at?: string
          user_dictionary?: string[] | null
          user_id: string
        }
        Update: {
          annual_renewal_amount?: number | null
          annual_renewal_at?: string | null
          avatar_url?: string | null
          billing_attempts?: number
          billing_email?: string | null
          billing_failure_notified_for?: string | null
          cancel_at_period_end?: boolean
          checklist_dismissed_at?: string | null
          created_at?: string
          contact_email?: string | null
          contact_email_pending?: string | null
          display_name?: string | null
          first_export_at?: string | null
          grandfathered?: boolean
          is_test?: boolean
          last_billed_at?: string | null
          last_billed_expiry?: string | null
          letters_answered_at?: string | null
          marketing_consent?: boolean
          marketing_consent_at?: string | null
          offers_consent?: boolean
          onboarded_at?: string | null
          paused_for_expiry?: string | null
          paused_until?: string | null
          pd_consent_at?: string | null
          pd_consent_revision?: string | null
          plan?: string
          plan_expires_at?: string | null
          plan_interval?: string
          recurring_inv_id?: string | null
          renewal_reminder_sent_for?: string | null
          retention_email_sent_at?: string | null
          signup_source?: Json | null
          trial_ends_at?: string | null
          trial_source?: string | null
          trial_started_at?: string | null
          trial_used?: boolean
          unsubscribe_token?: string
          updated_at?: string
          user_dictionary?: string[] | null
          user_id?: string
        }
        Relationships: []
      }
      recurring_consents: {
        Row: {
          consent_text: string | null
          consent_version: string | null
          created_at: string
          id: string
          inv_id: string | null
          ip: string | null
          plan: string
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          consent_text?: string | null
          consent_version?: string | null
          created_at?: string
          id?: string
          inv_id?: string | null
          ip?: string | null
          plan: string
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          consent_text?: string | null
          consent_version?: string | null
          created_at?: string
          id?: string
          inv_id?: string | null
          ip?: string | null
          plan?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      series: {
        Row: {
          created_at: string
          id: string
          title: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          title: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      timeline_events: {
        Row: {
          book_id: string
          chapter_id: string | null
          character_ids: string[]
          created_at: string
          description: string
          era: string
          id: string
          location_id: string | null
          position: number
          title: string
          type: string
          updated_at: string
          user_id: string
        }
        Insert: {
          book_id: string
          chapter_id?: string | null
          character_ids?: string[]
          created_at?: string
          description?: string
          era?: string
          id?: string
          location_id?: string | null
          position?: number
          title?: string
          type?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          chapter_id?: string | null
          character_ids?: string[]
          created_at?: string
          description?: string
          era?: string
          id?: string
          location_id?: string | null
          position?: number
          title?: string
          type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "timeline_events_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timeline_events_chapter_id_fkey"
            columns: ["chapter_id"]
            isOneToOne: false
            referencedRelation: "chapters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timeline_events_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      waitlist: {
        Row: {
          created_at: string
          email: string
          id: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
        }
        Relationships: []
      }
      writing_daily_progress: {
        Row: {
          book_id: string
          date: string
          doc_id: string
          doc_kind: string
          net_delta: number
          updated_at: string
          user_id: string
        }
        Insert: {
          book_id: string
          date: string
          doc_id: string
          doc_kind: string
          net_delta?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          date?: string
          doc_id?: string
          doc_kind?: string
          net_delta?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "writing_daily_progress_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      writing_snapshots: {
        Row: {
          book_id: string
          created_at: string
          date: string
          id: string
          user_id: string
          words: number
          written_words: number | null
        }
        Insert: {
          book_id: string
          created_at?: string
          date: string
          id?: string
          user_id: string
          words: number
          written_words?: number | null
        }
        Update: {
          book_id?: string
          created_at?: string
          date?: string
          id?: string
          user_id?: string
          words?: number
          written_words?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "writing_snapshots_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      answer_letters: { Args: { p_consent: boolean }; Returns: undefined }
      confirm_contact_email: { Args: { p_token: string }; Returns: boolean }
      request_contact_email: { Args: { p_email: string; p_user: string }; Returns: string }
      accept_book_invitation: { Args: { p_token: string }; Returns: string }
      ack_book_storage_cleanup: {
        Args: { p_book: string; p_bucket: string; p_names: string[] }
        Returns: undefined
      }
      book_owner_is_paid: { Args: { p_book: string }; Returns: boolean }
      list_deleted_chapters: {
        Args: { p_book: string }
        Returns: {
          chapter_id: string
          deleted_at: string
          id: string
          next_chapter_id: string | null
          prev_chapter_id: string | null
          title: string
          words: number
        }[]
      }
      purge_deleted_chapter: { Args: { p_id: string }; Returns: undefined }
      restore_deleted_chapter: { Args: { p_id: string; p_position?: number | null; p_require_anchor?: boolean }; Returns: string }
      list_book_collaborators: {
        Args: { p_book: string }
        Returns: {
          created_at: string
          email: string | null
          expires_at: string | null
          id: string | null
          kind: string
          role: string
          user_id: string | null
        }[]
      }
      list_book_storage_cleanup: {
        Args: { p_after_id?: number; p_book: string }
        Returns: {
          bucket_id: string
          id: number
          object_name: string
        }[]
      }
      remove_book_collaborator: { Args: { p_book: string; p_user: string }; Returns: undefined }
      revoke_book_invitation: { Args: { p_invitation: string }; Returns: undefined }
      set_marketing_consent: { Args: { p_consent: boolean }; Returns: undefined }
      unsubscribe_marketing: { Args: { p_token: string }; Returns: boolean }
      activate_payment: {
        Args: {
          p_amount: number
          p_grandfather?: boolean
          p_inv_id: string
          p_plan: string
          p_user_id: string
        }
        Returns: Json
      }
      append_user_dictionary_word: {
        Args: { p_user_id: string; p_word: string }
        Returns: undefined
      }
      apply_refund: {
        Args: { p_payment_id: string; p_request_id: string }
        Returns: Json
      }
      claim_customer_refund: {
        Args: { p_payment_id: string; p_user_id: string }
        Returns: string
      }
      can_recover_declined_annual_renewal: {
        Args: { p_expected_expiry: string; p_user_id: string }
        Returns: boolean
      }
      claim_billing_attempt: {
        Args: { p_expiry: string; p_expected_amount?: number; p_expected_interval?: string; p_max_attempts?: number; p_user_id: string }
        Returns: number
      }
      claim_billing_failure_notice: {
        Args: { p_expiry: string; p_user_id: string }
        Returns: boolean
      }
      claim_recurring_reconciliation_page: {
        Args: { p_run_started_at: string }
        Returns: {
          amount: number
          billing_email: string | null
          can_retry: boolean
          email: string | null
          inv_id: string
          plan: string
          plan_expires_at: string | null
          user_id: string
        }[]
      }
      claim_renewal_reminder: {
        Args: { p_expiry: string; p_expected_amount?: number; p_expected_interval?: string; p_user_id: string }
        Returns: boolean
      }
      chapter_character_alias_pattern: { Args: { p_aliases: string[] }; Returns: string | null }
      chapter_character_links_ready: { Args: never; Returns: boolean }
      change_chapter_character_links: {
        Args: {
          p_chapter_ids: string[]
          p_character_id: string
          p_enabled: boolean
          p_link: string
          p_previous_pov_id?: string
          p_replace?: boolean
        }
        Returns: undefined
      }
      compute_synopsis: { Args: { html: string }; Returns: string }
      decrement_lifetime_slot: { Args: never; Returns: boolean }
      downgrade_expired_subscriptions: {
        Args: { p_grace?: string; p_max_attempts?: number }
        Returns: {
          old_expires_at: string
          reason: string
          user_id: string
        }[]
      }
      duplicate_book_content: {
        Args: {
          p_characters: boolean
          p_encyclopedia?: boolean
          p_locations_map: boolean
          p_notes: boolean
          p_source: string
          p_target: string
          p_timeline: boolean
        }
        Returns: undefined
      }
      extend_plan: {
        Args: { days: number; target_user_id: string }
        Returns: undefined
      }
      find_auth_user_by_email: {
        Args: { p_email: string }
        Returns: {
          app_metadata: Json
          email: string
          id: string
        }[]
      }
      get_admin_activation_funnel: { Args: never; Returns: Json }
      get_admin_anomalies: { Args: never; Returns: Json }
      get_admin_audit_log: {
        Args: never
        Returns: {
          action: string
          created_at: string
          id: string
          is_test: boolean
          payload: Json
          target_email: string
          target_user_id: string
        }[]
      }
      get_admin_cancellations: { Args: never; Returns: Json }
      get_admin_dau_trend: {
        Args: never
        Returns: {
          dau: number
          day: string
        }[]
      }
      get_admin_retention: { Args: never; Returns: Json }
      get_admin_leads: { Args: never; Returns: Json }
      get_admin_revenue: { Args: never; Returns: Json }
      get_admin_stats: { Args: never; Returns: Json }
      get_admin_user_detail: { Args: { target_user_id: string }; Returns: Json }
      get_admin_users: {
        Args: never
        Returns: {
          books_count: number
          created_at: string
          email: string
          id: string
          is_test: boolean
          last_active: string
          plan: string
          suspended: boolean
          words_total: number
        }[]
      }
      get_billing_due: {
        Args: { p_max_attempts?: number }
        Returns: {
          billing_attempts: number
          billing_email: string
          email: string
          grandfathered: boolean
          is_retry: boolean
          pending_inv_id: string
          plan_expires_at: string
          plan_interval: string
          renewal_amount: number | null
          recurring_inv_id: string
          user_id: string
        }[]
      }
      get_feature_flags: {
        Args: never
        Returns: {
          enabled: boolean
          key: string
        }[]
      }
      get_inactive_users_for_retention: {
        Args: never
        Returns: {
          book_title: string
          display_name: string
          email: string
          user_id: string
        }[]
      }
      get_public_stats: { Args: never; Returns: Json }
      get_pending_customer_refunds: {
        Args: never
        Returns: {
          id: string
          inv_id: string
          refund_claimed_expiry: string | null
          refund_claimed_mandate: string | null
          refund_request_id: string | null
          refunded_at: string
          user_id: string
        }[]
      }
      get_recurring_reconciliation_due: {
        Args: never
        Returns: {
          amount: number
          billing_email: string | null
          can_retry: boolean
          email: string | null
          inv_id: string
          plan: string
          plan_expires_at: string | null
          user_id: string
        }[]
      }
      get_renewal_reminders_due: {
        Args: never
        Returns: {
          billing_email: string
          email: string
          grandfathered: boolean
          plan_expires_at: string
          plan_interval: string
          renewal_amount: number | null
          resumes: boolean
          user_id: string
        }[]
      }
      get_shared_book: { Args: { p_token: string }; Returns: Json }
      invoke_edge_function: {
        Args: { p_function: string; p_secret_name: string }
        Returns: number
      }
      is_admin: { Args: never; Returns: boolean }
      is_paid: { Args: { p_user_id: string }; Returns: boolean }
      mark_recurring_retry_safe: {
        Args: { p_inv_id: string }
        Returns: undefined
      }
      record_signup_source: { Args: { p_source: Json }; Returns: undefined }
      record_writing_progress: {
        Args: {
          p_book_id: string
          p_date: string
          p_delta: number
          p_doc_id: string
          p_doc_kind: string
        }
        Returns: number
      }
      record_writing_progress_once: {
        Args: {
          p_book_id: string
          p_date: string
          p_delta: number
          p_doc_id: string
          p_doc_kind: string
          p_operation_id: string
        }
        Returns: number
      }
      release_declined_annual_renewal: {
        Args: { p_expected_expiry: string; p_user_id: string }
        Returns: boolean
      }
      release_billing_failure_notice: {
        Args: { p_expiry: string; p_user_id: string }
        Returns: undefined
      }
      release_renewal_reminder: {
        Args: { p_expiry: string; p_expected_amount?: number; p_expected_interval?: string; p_user_id: string }
        Returns: undefined
      }
      remap_character_avatars: {
        Args: { p_book: string; p_map: Json }
        Returns: number
      }
      remove_user_dictionary_word: {
        Args: { p_user_id: string; p_word: string }
        Returns: undefined
      }
      reorder_chapters: { Args: { updates: Json }; Returns: undefined }
      rename_chapters: { Args: { updates: Json }; Returns: undefined }
      insert_draft_scene: {
        Args: {
          p_scene_id: string
          p_scene_updated_at: string
          p_chapter_id: string
          p_chapter_updated_at: string
          p_content: string
          p_words: number
        }
        Returns: Database["public"]["Tables"]["chapters"]["Row"][]
      }
      convert_draft_scene: {
        Args: {
          p_scene_id: string
          p_scene_updated_at: string
          p_chapter_id: string
          p_title: string
          p_words: number
          p_position: number
          p_positions: Json
          p_titles: Json
        }
        Returns: Database["public"]["Tables"]["chapters"]["Row"][]
      }
      reorder_notes: { Args: { updates: Json }; Returns: undefined }
      reorder_timeline_events: { Args: { updates: Json }; Returns: undefined }
      schedule_annual_pro_renewal: {
        Args: {
          p_amount: number | null
          p_consent_text: string | null
          p_consent_version: string
          p_expected_expiry: string
          p_expected_grandfathered: boolean | null
          p_ip: string | null
          p_user_agent: string | null
          p_user_id: string
        }
        Returns: Json
      }
      set_feature_flag: {
        Args: { p_enabled: boolean; p_key: string }
        Returns: undefined
      }
      set_lifetime_slots: { Args: { new_value: number }; Returns: undefined }
      set_subscription_pause: {
        Args: { p_months: number; p_user_id: string }
        Returns: Json
      }
      set_user_plan: {
        Args: { new_plan: string; target_user_id: string }
        Returns: undefined
      }
      set_user_test: {
        Args: { is_test_value: boolean; target_user_id: string }
        Returns: undefined
      }
      start_auto_trial: { Args: never; Returns: Json }
      start_pro_trial: { Args: never; Returns: Json }
      strip_html: { Args: { html: string }; Returns: string }
      suspend_user: {
        Args: { suspend: boolean; target_user_id: string }
        Returns: undefined
      }
      sync_character_chapters: {
        Args: { p_aliases: string[]; p_book_id: string; p_character_id: string }
        Returns: undefined
      }
      sync_character_chapters_by_pattern: {
        Args: { p_book_id: string; p_character_id: string; p_pattern: string }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
