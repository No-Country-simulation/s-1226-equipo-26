$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (
    Join-Path $PSScriptRoot '../../..'
)

Push-Location $repoRoot

try {

    $fixtureSource = Get-Content -Raw `
        backend/test/sql/deliveries-rls.sql

    $fixtureMatch = [regex]::Match(
        $fixtureSource,
        '(?ms)^DO \$setup\$[\s\S]*?^\$setup\$;'
    )

    if (-not $fixtureMatch.Success) {
        throw "No se encontraron los fixtures ED-209"
    }

    $fixture = $fixtureMatch.Value

    $checks = Get-Content -Raw `
        backend/test/sql/deliveries-operational-audit-checks.sql

    $sql = "BEGIN;`n"

    $sql += $fixture + "`n"

    $sql += $checks + "`n"

    $sql += "ROLLBACK;"

    $sql | docker exec -i `
        -e PGPASSWORD=postgres `
        supabase_db_ediflow `
        psql -X `
        -h 127.0.0.1 `
        -U postgres `
        -d postgres `
        -v ON_ERROR_STOP=1

    if ($LASTEXITCODE -ne 0) {
        throw "Fallaron las pruebas de auditoria ED-209"
    }

    Write-Host "ED-209: PRUEBAS DE AUDITORIA CORRECTAS"

} finally {

    Pop-Location

}
