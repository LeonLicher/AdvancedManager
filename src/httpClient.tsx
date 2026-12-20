/* eslint-disable @typescript-eslint/no-explicit-any */
type RequestOptions = {
    headers?: HeadersInit
    body?: any
}

class HttpClient {
    private baseUrl: string
    private backendUrl: string
    private token: string | null = null
    private refreshToken: string | null = null
    private onExpired: () => void = () => {}
    private recovery: Promise<boolean> | null = null
    public usedPlayerIds: Set<string> = new Set()
    private localPlayerIds: Set<string> = new Set()

    constructor(baseUrl: string, backendUrl: string) {
        this.baseUrl = baseUrl
        this.backendUrl = backendUrl
    }

    public setSession(
        token: string,
        refreshToken: string | null,
        onExpired: () => void
    ) {
        this.token = token
        this.refreshToken = refreshToken
        this.onExpired = onExpired
    }

    private expire(token: string) {
        if (this.token !== token) return
        this.token = null
        this.refreshToken = null
        this.onExpired()
    }

    private async rejectsSession(status: number, token: string) {
        if (status === 401) return true
        // A 403 can be limited to one league or action, so check the session
        // itself before giving up on it.
        const check = await fetch(`${this.baseUrl}/v4/user/settings`, {
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json',
            },
            cache: 'no-store',
            signal: AbortSignal.timeout(10000),
        })
        return check.status === 401 || check.status === 403
    }

    /** Resolves to true if the rejected request is worth repeating. */
    private async renew(token: string, status: number): Promise<boolean> {
        // Another request already renewed (or dropped) this session.
        if (this.token !== token) return this.token !== null
        if (!(await this.rejectsSession(status, token))) return false

        if (!this.refreshToken) {
            this.expire(token)
            return false
        }

        try {
            const response = await fetch(
                `${this.baseUrl}/v4/user/refreshtokens`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    },
                    body: JSON.stringify({ rtkn: this.refreshToken }),
                    signal: AbortSignal.timeout(15000),
                }
            )
            if (!response.ok) throw new Error('Refresh failed')
            const data = await response.json()
            if (data.err || !data.tkn) throw new Error('Missing access token')

            this.token = data.tkn
            this.refreshToken = data.rtkn || this.refreshToken
            return true
        } catch {
            this.expire(token)
            return false
        }
    }

    // Simultaneous failures share one renewal: the refresh token rotates.
    private recover(token: string, status: number) {
        this.recovery ??= this.renew(token, status).finally(() => {
            this.recovery = null
        })
        return this.recovery
    }

    // Method to fetch and store player IDs initially
    public async fetchAndStorePlayerIds(): Promise<void> {
        try {
            const response = await fetch('/player-images/players.json')
            const playerIds: string[] = await response.json()
            playerIds.forEach((id) => this.localPlayerIds.add(id))
        } catch {
            // players.json is optional; fall back to remote images
        }
    }

    private async request<T>(
        method: string,
        url: string,
        { headers = {}, body }: RequestOptions = {}
    ): Promise<T> {
        let fullUrl: string
        if (url.includes('api')) {
            fullUrl = `${this.backendUrl}${url}`
        } else {
            fullUrl = `${this.baseUrl}${url}`
        }

        const send = (token: string | null) => {
            const requestHeaders = new Headers(headers)
            requestHeaders.append('Content-Type', 'application/json')
            requestHeaders.append('Accept', 'application/json')
            if (token) {
                requestHeaders.append('Authorization', `Bearer ${token}`)
            }
            return fetch(fullUrl, {
                method,
                headers: requestHeaders,
                body: body ? JSON.stringify(body) : undefined,
            })
        }

        const authenticated =
            url.startsWith('/v4/') &&
            url !== '/v4/user/login' &&
            url !== '/v4/user/refreshtokens'
        const token = authenticated ? this.token : null
        const rejected = (status: number) => status === 401 || status === 403

        let response = await send(token)
        if (
            token &&
            rejected(response.status) &&
            (await this.recover(token, response.status)) &&
            this.token
        ) {
            const fresh = this.token
            response = await send(fresh)
            if (
                rejected(response.status) &&
                (await this.rejectsSession(response.status, fresh))
            ) {
                this.expire(fresh)
            }
        }

        if (!response.ok) {
            throw new Error(`HTTP error! Status: ${response.status}`)
        }

        return response.json()
    }

    public get<T>(url: string, headers?: HeadersInit): Promise<T> {
        return this.request<T>('GET', url, { headers })
    }

    public post<T>(url: string, body: any, headers?: HeadersInit): Promise<T> {
        return this.request<T>('POST', url, { headers, body })
    }

    public put<T>(url: string, body: any, headers?: HeadersInit): Promise<T> {
        return this.request<T>('PUT', url, { headers, body })
    }

    public delete<T>(url: string, headers?: HeadersInit): Promise<T> {
        return this.request<T>('DELETE', url, { headers })
    }

    public getPlayerImageUrl(playerId: string): string {
        console.log(`Fetching image for player ID: ${playerId}`)
        console.log(this.getMissingPlayerIds())
        return `/AdvancedManager/player-images/${playerId}.png`
    }

    // New method to get formatted used player IDs
    public getFormattedUsedPlayerIds(): string {
        return Array.from(this.usedPlayerIds).join(',')
    }

    // Keep the existing method for compatibility
    public getUsedPlayerIds(): string[] {
        return Array.from(this.usedPlayerIds)
    }

    // Get missing player IDs and log them
    public getMissingPlayerIds(): string[] {
        const missing = Array.from(this.usedPlayerIds).filter(id => !this.localPlayerIds.has(id))
        if (missing.length > 0) {
            console.log(`Missing player IDs: ${missing.join(',')}`)
        }
        return missing
    }
}

export default HttpClient
