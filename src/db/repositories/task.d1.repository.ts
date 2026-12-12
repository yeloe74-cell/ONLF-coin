                    input.description,
                    input.category,
                    input.rewardType,
                    rewardCoin,
                    rewardHz,
                    cooldownHours,
                    input.isRepeatable ? 1 : 0,
                    input.verificationType,
                    verificationData,
                    expiryAt,
                    maxCompletions,
                    now,
                    now,
                ],
            );
        } catch (error) {
            throw error;
        }

        const task =
            await this.findTaskById(id);

        if (!task) {
            throw operationFailure(
                'Task creation failed',
            );
        }

        return task;
    }

    // --------------------------------------------------------

    async updateTask(
        taskId: string,
        input: UpdateTaskInput,
        updatedAt: string,
    ): Promise<boolean> {
        const id = requireId(
            taskId,
            'taskId',
        );

        const ts = requireTimestamp(
            updatedAt,
            'updatedAt',
        );

        if (!input) {
            throw invalidInput(
                'input required',
            );
        }

        const fields: string[] = [];
        const params: unknown[] = [];

        if (input.title !== undefined) {
            fields.push('title = ?');

            params.push(
                requireNonEmptyText(
                    input.title,
                    'title',
                    500,
                ),
            );
        }

        if (
            input.description !== undefined
        ) {
            fields.push('description = ?');

            params.push(
                input.description === null
                    ? null
                    : requireNonEmptyText(
                        input.description,
                        'description',
                        5000,
                    ),
            );
        }

        if (
            input.category !== undefined
        ) {
            if (
                !isCategory(
                    input.category,
                )
            ) {
                throw invalidInput(
                    'Invalid category',
                );
            }

            fields.push('category = ?');
            params.push(
                input.category,
            );
        }

        if (
            input.rewardType !== undefined
        ) {
            if (
                !isRewardType(
                    input.rewardType,
                )
            ) {
                throw invalidInput(
                    'Invalid rewardType',
                );
            }

            fields.push('reward_type = ?');
            params.push(
                input.rewardType,
            );
        }

        if (
            input.rewardCoin !== undefined
        ) {
            fields.push('reward_coin = ?');

            params.push(
                requireNonNegNumber(
                    input.rewardCoin,
                    'rewardCoin',
                ),
            );
        }

        if (
            input.rewardHz !== undefined
        ) {
            fields.push('reward_hz = ?');

            params.push(
                requireNonNegNumber(
                    input.rewardHz,
                    'rewardHz',
                ),
            );
        }

        if (
            input.cooldownHours !== undefined
        ) {
            fields.push('cooldown_hours = ?');

            params.push(
                requireNullableNonNegNumber(
                    input.cooldownHours,
                    'cooldownHours',
                ),
            );
        }

        if (
            input.isRepeatable !== undefined
        ) {
            if (
                typeof input.isRepeatable !==
                'boolean'
            ) {
                throw invalidInput(
                    'isRepeatable must be a boolean',
                );
            }

            fields.push('is_repeatable = ?');

            params.push(
                input.isRepeatable ? 1 : 0,
            );
        }

        if (
            input.isActive !== undefined
        ) {
            if (
                typeof input.isActive !==
                'boolean'
            ) {
                throw invalidInput(
                    'isActive must be a boolean',
                );
            }

            fields.push('is_active = ?');

            params.push(
                input.isActive ? 1 : 0,
            );
        }

        if (
            input.verificationType !== undefined
        ) {
            if (
                !isVerificationType(
                    input.verificationType,
                )
            ) {
                throw invalidInput(
                    'Invalid verificationType',
                );
            }

            fields.push(
                'verification_type = ?',
            );

            params.push(
                input.verificationType,
            );
        }

        if (
            input.verificationData !== undefined
        ) {
            fields.push(
                'verification_data = ?',
            );

            params.push(
                input.verificationData === null
                    ? null
                    : requireNonEmptyText(
                        input.verificationData,
                        'verificationData',
                        10000,
                    ),
            );
        }

        if (
            input.expiryAt !== undefined
        ) {
            fields.push('expiry_at = ?');

            params.push(
                requireNullableTimestamp(
                    input.expiryAt,
                    'expiryAt',
                ),
            );
        }

        if (
            input.maxCompletions !== undefined
        ) {
            fields.push(
                'max_completions = ?',
            );

            params.push(
                requireNullableNonNegInt(
                    input.maxCompletions,
                    'maxCompletions',
                ),
            );
        }

        if (fields.length === 0) {
            return false;
        }

        fields.push('updated_at = ?');
        params.push(ts);
        params.push(id);

        const result = await this.execute(
            `
            UPDATE tasks
            SET ${fields.join(', ')}
            WHERE id = ?
            `,
            params,
        );

        return result.affectedRows === 1;
    }

    // --------------------------------------------------------

    async setActive(
        taskId: string,
        isActive: boolean,
        updatedAt: string,
    ): Promise<boolean> {
        const id = requireId(
            taskId,
            'taskId',
        );

        const ts = requireTimestamp(
            updatedAt,
            'updatedAt',
        );

        if (typeof isActive !== 'boolean') {
            throw invalidInput(
                'isActive must be a boolean',
            );
        }

        const result = await this.execute(
            `
            UPDATE tasks
            SET is_active = ?, updated_at = ?
            WHERE id = ?
            `,
            [
                isActive ? 1 : 0,
                ts,
                id,
            ],
        );

        return result.affectedRows === 1;
    }

    // ========================================================
    // COMPLETION LOOKUP
    // ========================================================

    async findCompletionById(
        id: string,
    ): Promise<TaskCompletion | null> {
        const completionId = requireId(
            id,
            'id',
        );

        const row =
            await this.queryOne<CompletionRow>(
                `
                SELECT ${COMPLETION_COLUMNS}
                FROM task_completions
                WHERE id = ?
                LIMIT 1
                `,
                [completionId],
            );

        return row
            ? toCompletion(row)
            : null;
    }

    // --------------------------------------------------------

    async findCompletionByKey(
        idempotencyKey: string,
    ): Promise<TaskCompletion | null> {
        const key = requireId(
            idempotencyKey,
            'idempotencyKey',
        );

        const row =
            await this.queryOne<CompletionRow>(
                `
                SELECT ${COMPLETION_COLUMNS}
                FROM task_completions
                WHERE idempotency_key = ?
                LIMIT 1
                `,
                [key],
            );

        return row
            ? toCompletion(row)
            : null;
    }

    // --------------------------------------------------------

    async hasUserCompleted(
        userId: string,
        taskId: string,
    ): Promise<boolean> {
        const uid = requireId(
            userId,
            'userId',
        );

        const tid = requireId(
            taskId,
            'taskId',
        );

        const row =
            await this.queryOne<{
                id: string;
            }>(
                `
                SELECT id
                FROM task_completions
                WHERE user_id = ?
                  AND task_id = ?
                LIMIT 1
                `,
                [uid, tid],
            );

        return row !== null;
    }

    // --------------------------------------------------------

    async countUserCompletions(
        userId: string,
        taskId: string,
    ): Promise<number> {
        const uid = requireId(
            userId,
            'userId',
        );

        const tid = requireId(
            taskId,
            'taskId',
        );

        const row =
            await this.queryOne<CountRow>(
                `
                SELECT COUNT(*) AS count
                FROM task_completions
                WHERE user_id = ?
                  AND task_id = ?
                `,
                [uid, tid],
            );

        return row?.count ?? 0;
    }

    // --------------------------------------------------------

    async getLastCompletionAt(
        userId: string,
        taskId: string,
    ): Promise<string | null> {
        const uid = requireId(
            userId,
            'userId',
        );

        const tid = requireId(
            taskId,
            'taskId',
        );

        const row =
            await this.queryOne<LastCompletionRow>(
                `
                SELECT completed_at
                FROM task_completions
                WHERE user_id = ?
                  AND task_id = ?
                ORDER BY completed_at DESC
                LIMIT 1
                `,
                [uid, tid],
            );

        return row?.completed_at ?? null;
    }

    // ========================================================
    // COMPLETION WRITES
    // ========================================================

    async createCompletion(
        input: CreateCompletionInput,
    ): Promise<TaskCompletion | null> {
        if (!input) {
            throw invalidInput(
                'input required',
            );
        }

        const id = requireId(
            input.id,
            'id',
        );

        const userId = requireId(
            input.userId,
            'userId',
        );

        const taskId = requireId(
            input.taskId,
            'taskId',
        );

        const key = requireId(
            input.idempotencyKey,
            'idempotencyKey',
        );

        const completedAt = requireTimestamp(
            input.completedAt,
            'completedAt',
        );

        try {
            await this.execute(
                `
                INSERT INTO task_completions (
                    id,
                    user_id,
                    task_id,
                    reward_claimed,
                    idempotency_key,
                    completed_at
                )
                VALUES (
                    ?, ?, ?, 0, ?, ?
                )
                `,
                [
                    id,
                    userId,
                    taskId,
                    key,
                    completedAt,
                ],
            );
        } catch (error) {
            if (
                error instanceof DatabaseError &&
                error.code ===
                    'DB_CONSTRAINT_VIOLATION'
            ) {
                return null;
            }

            throw error;
        }

        return this.findCompletionById(id);
    }

    // --------------------------------------------------------

    async markRewardClaimed(
        completionId: string,
    ): Promise<boolean> {
        const id = requireId(
            completionId,
            'completionId',
        );

        const result = await this.execute(
            `
            UPDATE task_completions
            SET reward_claimed = 1
            WHERE id = ?
              AND reward_claimed = 0
            `,
            [id],
        );

        return result.affectedRows === 1;
    }

    // ========================================================
    // COMPLETION LISTS
    // ========================================================

    async listCompletions(
        filter: CompletionFilter = {},
    ): Promise<FindResult<TaskCompletion>> {
        const conditions: string[] = [];
        const params: unknown[] = [];

        if (
            filter.userId !== undefined
        ) {
            conditions.push('user_id = ?');

            params.push(
                requireId(
                    filter.userId,
                    'userId',
                ),
            );
        }

        if (
            filter.taskId !== undefined
        ) {
            conditions.push('task_id = ?');

            params.push(
                requireId(
                    filter.taskId,
                    'taskId',
                ),
            );
        }

        if (
            filter.rewardClaimed !== undefined
        ) {
            if (
                filter.rewardClaimed !== 0 &&
                filter.rewardClaimed !== 1
            ) {
                throw invalidInput(
                    'rewardClaimed must be 0 or 1',
                );
            }

            conditions.push(
                'reward_claimed = ?',
            );

            params.push(
                filter.rewardClaimed,
            );
        }

        const where =
            conditions.length > 0
                ? conditions.join(' AND ')
                : '';

        const orderBy =
            normalizeOrderBy(
                filter.orderBy,
                ALLOWED_COMPLETION_ORDER,
                'completed_at',
            );

        const orderDirection =
            normalizeOrderDirection(
                filter.orderDirection,
            );

        const result =
            await this.findPaginated(
                {
                    limit:
                        normalizeLimit(
                            filter.limit,
                        ),

                    offset:
                        normalizeOffset(
                            filter.offset,
                        ),

                    orderBy,
                    orderDirection,
                },
                where,
                params,
            );

        return {
            items:
                result.items.map(toCompletion),

            total:
                result.total,

            limit:
                result.limit,

            offset:
                result.offset,
        };
    }

    // --------------------------------------------------------

    async listUserCompletions(
        userId: string,
        options?: FindOptions,
    ): Promise<FindResult<TaskCompletion>> {
        return this.listCompletions({
            ...(options ?? {}),
            userId,
        });
    }

    // --------------------------------------------------------

    async countCompletions(
        filter: CompletionFilter = {},
    ): Promise<number> {
        const conditions: string[] = [];
        const params: unknown[] = [];

        if (
            filter.userId !== undefined
        ) {
            conditions.push('user_id = ?');

            params.push(
                requireId(
                    filter.userId,
                    'userId',
                ),
            );
        }

        if (
            filter.taskId !== undefined
        ) {
            conditions.push('task_id = ?');

            params.push(
                requireId(
                    filter.taskId,
                    'taskId',
                ),
            );
        }

        if (
            filter.rewardClaimed !== undefined
        ) {
            if (
                filter.rewardClaimed !== 0 &&
                filter.rewardClaimed !== 1
            ) {
                throw invalidInput(
                    'rewardClaimed must be 0 or 1',
                );
            }

            conditions.push(
                'reward_claimed = ?',
            );

            params.push(
                filter.rewardClaimed,
            );
        }

        const where =
            conditions.length > 0
                ? `WHERE ${conditions.join(' AND ')}`
                : '';

        const row =
            await this.queryOne<CountRow>(
                `
                SELECT COUNT(*) AS count
                FROM task_completions
                ${where}
                `,
                params,
            );

        return row?.count ?? 0;
    }

    // ========================================================
    // BULK READS
    // ========================================================

    async getCompletionsForUsers(
        userIds: readonly string[],
        taskId: string,
    ): Promise<
        Map<string, TaskCompletion[]>
    > {
        const result =
            new Map<string, TaskCompletion[]>();

        if (userIds.length === 0) {
            return result;
        }

        const tid = requireId(
            taskId,
            'taskId',
        );

        const ids = userIds.map((id) =>
            requireId(id, 'userId'),
        );

        for (
            let i = 0;
            i < ids.length;
            i += BULK_CHUNK_SIZE
        ) {
            const chunk = ids.slice(
                i,
                i + BULK_CHUNK_SIZE,
            );

            const placeholders = chunk
                .map(() => '?')
                .join(', ');

            const rows =
                await this.queryMany<CompletionRow>(
                    `
                    SELECT ${COMPLETION_COLUMNS}
                    FROM task_completions
                    WHERE user_id IN (${placeholders})
                      AND task_id = ?
                    `,
                    [...chunk, tid],
                );

            for (const row of rows) {
                const completion =
                    toCompletion(row);

                const list =
                    result.get(
                        completion.user_id,
                    ) ?? [];

                list.push(completion);

                result.set(
                    completion.user_id,
                    list,
                );
            }
        }

        return result;
    }
}
