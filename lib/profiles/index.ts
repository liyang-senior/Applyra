import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { withDb } from "@/lib/server/db";
import {
  sanitizeProfileData,
  type ResumeProfile,
  type ResumeProfileData,
  type ResumeProfileListItem,
} from "@/lib/profiles/types";
import type { Account } from "@/lib/server/types";

type ProfileRow = {
  id: string;
  data: ResumeProfileData;
  created_at: Date;
  updated_at: Date;
};

type AssigneeRow = {
  profile_id: string;
  user_id: string;
  name: string;
  email: string;
};

export type ProfileFilters = {
  userName?: string;
  userEmail?: string;
  gender?: string;
  techStack?: string;
  assigneeIds?: string[];
};

function toProfile(
  row: ProfileRow,
  assigneeIds: string[] = [],
): ResumeProfile {
  return {
    id: row.id,
    data: row.data,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    assigneeIds,
  };
}

async function loadAssignees(
  client: PoolClient,
  profileIds: string[],
): Promise<Map<string, Array<{ id: string; name: string; email: string }>>> {
  const map = new Map<
    string,
    Array<{ id: string; name: string; email: string }>
  >();
  if (profileIds.length === 0) return map;

  const result = await client.query<AssigneeRow>(
    `SELECT a.profile_id, a.user_id, u.name, u.email
     FROM resume_profile_assignees a
     JOIN users u ON u.id = a.user_id
     WHERE a.profile_id = ANY($1::uuid[])
     ORDER BY u.name ASC, u.email ASC`,
    [profileIds],
  );

  for (const row of result.rows) {
    const list = map.get(row.profile_id) || [];
    list.push({ id: row.user_id, name: row.name || "", email: row.email });
    map.set(row.profile_id, list);
  }
  return map;
}

export async function listAssignableAccounts(
  audience: "staff" | "users" = "staff",
): Promise<Account[]> {
  return withDb(async (client) => {
    const result = await client.query<{
      id: string;
      email: string;
      name: string;
      role: string;
      active: boolean;
      created_at: Date;
    }>(
      `SELECT id, email, name, role, active, created_at
       FROM users
       WHERE role = ANY($1::text[])
       ORDER BY name ASC, email ASC`,
      [audience === "users" ? ["user"] : ["admin", "user"]],
    );
    return result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name || "",
      role: row.role === "admin" ? "admin" : "user",
      active: row.active,
      createdAt: row.created_at.toISOString(),
    }));
  });
}

export async function listResumeProfiles(
  filters: ProfileFilters = {},
): Promise<ResumeProfileListItem[]> {
  return withDb(async (client) => {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters.gender && filters.gender !== "all") {
      params.push(filters.gender);
      clauses.push(`data->>'gender' = $${params.length}`);
    }
    if (filters.techStack?.trim()) {
      params.push(`%${filters.techStack.trim().toLowerCase()}%`);
      clauses.push(`LOWER(COALESCE(data->>'techStack', '')) LIKE $${params.length}`);
    }
    if (filters.userName?.trim()) {
      params.push(`%${filters.userName.trim().toLowerCase()}%`);
      clauses.push(`EXISTS (
        SELECT 1 FROM resume_profile_assignees a
        JOIN users u ON u.id = a.user_id
        WHERE a.profile_id = resume_profiles.id
          AND LOWER(COALESCE(u.name, '')) LIKE $${params.length}
      )`);
    }
    if (filters.userEmail?.trim()) {
      params.push(`%${filters.userEmail.trim().toLowerCase()}%`);
      clauses.push(`EXISTS (
        SELECT 1 FROM resume_profile_assignees a
        JOIN users u ON u.id = a.user_id
        WHERE a.profile_id = resume_profiles.id
          AND LOWER(u.email) LIKE $${params.length}
      )`);
    }
    if (filters.assigneeIds && filters.assigneeIds.length > 0) {
      params.push(filters.assigneeIds);
      clauses.push(`EXISTS (
        SELECT 1 FROM resume_profile_assignees a
        WHERE a.profile_id = resume_profiles.id
          AND a.user_id = ANY($${params.length}::uuid[])
      )`);
    }

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const result = await client.query<ProfileRow>(
      `SELECT * FROM resume_profiles ${where} ORDER BY updated_at DESC`,
      params,
    );
    const assignees = await loadAssignees(
      client,
      result.rows.map((row) => row.id),
    );

    return result.rows.map((row) => {
      const people = assignees.get(row.id) || [];
      return {
        id: row.id,
        name: row.data.name,
        email: row.data.email,
        title: row.data.title,
        gender: row.data.gender,
        techStack: row.data.techStack,
        linkedin: row.data.linkedin,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        assignees: people,
      };
    });
  });
}

export type AssignedProfileInfo = {
  id: string;
  name: string;
  title: string;
  email: string;
  phone: string;
  location: string;
  zip: string;
  street: string;
  birthday: string;
  ssn: string;
  linkedin: string;
  cvLink: string;
  assigneeIds: string[];
};

function toAssignedProfileInfo(
  row: ProfileRow,
  assigneeIds: string[],
): AssignedProfileInfo {
  return {
    id: row.id,
    name: row.data.name,
    title: row.data.title,
    email: row.data.email,
    phone: row.data.phone,
    location: row.data.location,
    zip: row.data.zip,
    street: row.data.street,
    birthday: row.data.birthday,
    ssn: row.data.ssn,
    linkedin: row.data.linkedin,
    cvLink: row.data.cvLink,
    assigneeIds,
  };
}

async function mapProfileInfo(client: PoolClient, rows: ProfileRow[]) {
  const assignees = await loadAssignees(
    client,
    rows.map((row) => row.id),
  );
  return rows.map((row) =>
    toAssignedProfileInfo(
      row,
      (assignees.get(row.id) || []).map((person) => person.id),
    ),
  );
}

export async function listAllProfileInfo(
  assigneeIds: string[] = [],
): Promise<AssignedProfileInfo[]> {
  return withDb(async (client) => {
    const params: unknown[] = [];
    let where = "";
    if (assigneeIds.length > 0) {
      params.push(assigneeIds);
      where = `WHERE EXISTS (
        SELECT 1 FROM resume_profile_assignees a
        WHERE a.profile_id = resume_profiles.id
          AND a.user_id = ANY($1::uuid[])
      )`;
    }
    const result = await client.query<ProfileRow>(
      `SELECT * FROM resume_profiles ${where} ORDER BY LOWER(data->>'name')`,
      params,
    );
    return mapProfileInfo(client, result.rows);
  });
}

export async function listAssignedProfileInfo(
  userId: string,
): Promise<AssignedProfileInfo[]> {
  return withDb(async (client) => {
    const result = await client.query<ProfileRow>(
      `SELECT p.*
       FROM resume_profiles p
       JOIN resume_profile_assignees a ON a.profile_id = p.id
       WHERE a.user_id = $1
       ORDER BY LOWER(p.data->>'name')`,
      [userId],
    );
    return mapProfileInfo(client, result.rows);
  });
}

export async function listProfilesForUser(
  userId: string,
): Promise<ResumeProfileListItem[]> {
  return withDb(async (client) => {
    const result = await client.query<ProfileRow>(
      `SELECT p.*
       FROM resume_profiles p
       JOIN resume_profile_assignees a ON a.profile_id = p.id
       WHERE a.user_id = $1
       ORDER BY p.updated_at DESC`,
      [userId],
    );
    const assignees = await loadAssignees(
      client,
      result.rows.map((row) => row.id),
    );
    return result.rows.map((row) => {
      const people = assignees.get(row.id) || [];
      return {
        id: row.id,
        name: row.data.name,
        email: row.data.email,
        title: row.data.title,
        gender: row.data.gender,
        techStack: row.data.techStack,
        linkedin: row.data.linkedin,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        assignees: people,
      };
    });
  });
}

export async function getResumeProfile(
  id: string,
): Promise<ResumeProfile | null> {
  return withDb(async (client) => {
    const result = await client.query<ProfileRow>(
      "SELECT * FROM resume_profiles WHERE id = $1",
      [id],
    );
    const row = result.rows[0];
    if (!row) return null;
    const assignees = await loadAssignees(client, [id]);
    return toProfile(
      row,
      (assignees.get(id) || []).map((person) => person.id),
    );
  });
}

export async function userCanAccessProfile(
  viewer: Account,
  profileId: string,
): Promise<boolean> {
  if (viewer.role === "owner") return true;
  return withDb(async (client) => {
    const result = await client.query(
      `SELECT 1 FROM resume_profile_assignees
       WHERE profile_id = $1 AND user_id = $2`,
      [profileId, viewer.id],
    );
    return result.rowCount !== 0;
  });
}

export async function createResumeProfile(
  dataInput: unknown,
  assigneeIds: string[] = [],
  actor?: Account,
): Promise<{ ok: true; profile: ResumeProfile } | { ok: false; error: string }> {
  const data = sanitizeProfileData(dataInput);
  if (!data) return { ok: false, error: "Enter a profile name." };
  if (!data.techStack.trim()) {
    return { ok: false, error: "Enter a tech stack." };
  }
  if (data.gender !== "male" && data.gender !== "female") {
    return { ok: false, error: "Select Male or Female." };
  }

  return withDb(async (client) => {
    const id = randomUUID();
    const now = new Date();
    const requested = [...new Set(assigneeIds.filter(Boolean))];
    if (actor?.role === "admin") {
      const blocked = await client.query(
        `SELECT 1 FROM users
         WHERE id = ANY($1::uuid[]) AND role = 'admin'`,
        [requested],
      );
      if ((blocked.rowCount || 0) > 0) {
        return { ok: false, error: "Only the owner can assign profiles to admins." };
      }
    }
    const nextAssignees = actor
      ? [...new Set([actor.id, ...requested])]
      : requested;
    await client.query(
      `INSERT INTO resume_profiles (id, data, created_at, updated_at)
       VALUES ($1, $2::jsonb, $3, $3)`,
      [id, JSON.stringify(data), now],
    );
    await setAssignees(client, id, nextAssignees);
    if (actor) {
      await client.query(
        `INSERT INTO resume_profile_assignees (profile_id, user_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [id, actor.id],
      );
    }
    const saved = await loadAssignees(client, [id]);
    return {
      ok: true,
      profile: toProfile(
        { id, data, created_at: now, updated_at: now },
        (saved.get(id) || []).map((person) => person.id),
      ),
    };
  });
}

export async function updateResumeProfile(
  id: string,
  dataInput: unknown,
): Promise<{ ok: true; profile: ResumeProfile } | { ok: false; error: string }> {
  const data = sanitizeProfileData(dataInput);
  if (!data) return { ok: false, error: "Enter a profile name." };
  if (!data.techStack.trim()) {
    return { ok: false, error: "Enter a tech stack." };
  }
  if (data.gender !== "male" && data.gender !== "female") {
    return { ok: false, error: "Select Male or Female." };
  }

  return withDb(async (client) => {
    const existing = await client.query<ProfileRow>(
      "SELECT * FROM resume_profiles WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) return { ok: false, error: "Profile not found." };

    const now = new Date();
    const result = await client.query<ProfileRow>(
      `UPDATE resume_profiles
       SET data = $2::jsonb, updated_at = $3
       WHERE id = $1
       RETURNING *`,
      [id, JSON.stringify(data), now],
    );
    const assignees = await loadAssignees(client, [id]);
    return {
      ok: true,
      profile: toProfile(
        result.rows[0],
        (assignees.get(id) || []).map((person) => person.id),
      ),
    };
  });
}

export async function deleteResumeProfile(id: string): Promise<boolean> {
  return withDb(async (client) => {
    const result = await client.query(
      "DELETE FROM resume_profiles WHERE id = $1",
      [id],
    );
    return (result.rowCount || 0) > 0;
  });
}

async function setAssignees(
  client: PoolClient,
  profileId: string,
  assigneeIds: string[],
) {
  const unique = [...new Set(assigneeIds.filter(Boolean))];
  await client.query(
    `DELETE FROM resume_profile_assignees
     WHERE profile_id = $1
       AND user_id IN (SELECT id FROM users WHERE role <> 'owner')`,
    [profileId],
  );
  if (unique.length === 0) return;

  const allowed = await client.query<{ id: string }>(
    `SELECT id FROM users
     WHERE id = ANY($1::uuid[]) AND role <> 'owner'`,
    [unique],
  );
  for (const row of allowed.rows) {
    await client.query(
      `INSERT INTO resume_profile_assignees (profile_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [profileId, row.id],
    );
  }
}

export async function assignResumeProfile(
  profileId: string,
  assigneeIds: string[],
  actor: Account,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withDb(async (client) => {
    const existing = await client.query(
      "SELECT 1 FROM resume_profiles WHERE id = $1",
      [profileId],
    );
    if (!existing.rows[0]) return { ok: false, error: "Profile not found." };

    const requested = [...new Set(assigneeIds.filter(Boolean))];
    if (actor.role === "owner") {
      await setAssignees(client, profileId, requested);
      return { ok: true };
    }
    if (actor.role !== "admin") {
      return { ok: false, error: "Only admins can assign profiles." };
    }

    const mine = await client.query(
      `SELECT 1 FROM resume_profile_assignees
       WHERE profile_id = $1 AND user_id = $2`,
      [profileId, actor.id],
    );
    if (!mine.rows[0]) {
      return { ok: false, error: "You can assign only profiles assigned to you." };
    }

    const accounts =
      requested.length === 0
        ? []
        : (
            await client.query<{ id: string; role: string }>(
              `SELECT id, role FROM users WHERE id = ANY($1::uuid[])`,
              [requested],
            )
          ).rows;
    const already = new Set(
      (
        await client.query<{ user_id: string }>(
          `SELECT user_id FROM resume_profile_assignees WHERE profile_id = $1`,
          [profileId],
        )
      ).rows.map((row) => row.user_id),
    );
    if (
      accounts.some(
        (account) =>
          (account.role === "admin" || account.role === "owner") &&
          !already.has(account.id),
      )
    ) {
      return { ok: false, error: "Only the owner can assign profiles to admins." };
    }

    const keptAdmins = (
      await client.query<{ user_id: string }>(
        `SELECT a.user_id
         FROM resume_profile_assignees a
         JOIN users u ON u.id = a.user_id
         WHERE a.profile_id = $1 AND u.role = 'admin'`,
        [profileId],
      )
    ).rows.map((row) => row.user_id);
    const users = accounts
      .filter((account) => account.role === "user")
      .map((account) => account.id);
    await setAssignees(client, profileId, [...keptAdmins, ...users]);
    return { ok: true };
  });
}
