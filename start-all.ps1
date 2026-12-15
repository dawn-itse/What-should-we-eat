param([switch]$NoBuild)

$ErrorActionPreference = 'Stop'
$EnvFile = Join-Path $PSScriptRoot 'backend/.env'
$ComposeFile = Join-Path $PSScriptRoot 'backend/compose.yaml'
$ComposeArgs = @('compose', '--env-file', $EnvFile, '-f', $ComposeFile)
$ApiKeys = @('GOONG_API_KEY', 'GOONG_MAPTILES_KEY', 'METEOSOURCE_API_KEY')
$Services = @(
  'context-weather-service', 'nlp-conversation-service', 'restaurant-search-service',
  'routing-geo-service', 'feedback-review-service', 'user-preference-service', 'auth-service'
)

function Read-Secret([string]$Prompt) {
  $secret = Read-Host $Prompt -AsSecureString
  try {
    return ([System.Net.NetworkCredential]::new('', $secret).Password).Trim()
  } finally {
    $secret.Dispose()
  }
}

function Set-ApiKeys {
  $content = [IO.File]::ReadAllText($EnvFile)
  $updated = $false
  foreach ($key in $ApiKeys) {
    $value = Read-Secret "$key (Enter để giữ giá trị hiện có)"
    if (-not $value) { continue }

    # Compose reads single-quoted values literally, including dollar signs.
    $line = "$key='" + $value.Replace("'", "\'") + "'"
    $assignment = [regex]::new("(?m)^[ \t]*(?:export[ \t]+)?$key[ \t]*=[^\r\n]*")
    if ($assignment.IsMatch($content)) {
      $content = $assignment.Replace($content, [System.Text.RegularExpressions.MatchEvaluator]{ param($match) $line })
    } else {
      $content = $content.TrimEnd("`r", "`n") + [Environment]::NewLine + $line + [Environment]::NewLine
    }
    $updated = $true
  }
  if ($updated) {
    $temporaryFile = "$EnvFile.$([guid]::NewGuid()).tmp"
    try {
      [IO.File]::WriteAllText($temporaryFile, $content)
      [IO.File]::Replace($temporaryFile, $EnvFile, [NullString]::Value)
    } finally {
      if (Test-Path -LiteralPath $temporaryFile) { Remove-Item -LiteralPath $temporaryFile }
    }
  }
}

function Invoke-Compose {
  $dockerArgs = $args
  & docker @ComposeArgs @dockerArgs
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose thất bại ($($dockerArgs[0]), mã $LASTEXITCODE)." }
}

function Get-PublishedUrl([string]$Service, [int]$ContainerPort) {
  $binding = Invoke-Compose port $Service $ContainerPort
  if ("$binding" -notmatch ':(\d+)$') { throw "Không tìm thấy cổng host của $Service." }
  return "http://127.0.0.1:$($Matches[1])"
}

function Get-NgrokErrorCode {
  $ErrorActionPreference = 'Continue'
  $logs = & docker @ComposeArgs logs --since 45s --tail 40 ngrok 2>&1
  if ($LASTEXITCODE -eq 0) {
    $codes = [regex]::Matches(($logs -join "`n"), 'ERR_NGROK_\d+')
    if ($codes.Count) { return $codes[$codes.Count - 1].Value }
  }
}

function Invoke-Http([string]$Uri, [string]$Json, [hashtable]$Headers = @{}) {
  $method = if ($Json) { [Net.Http.HttpMethod]::Post } else { [Net.Http.HttpMethod]::Get }
  $request = [Net.Http.HttpRequestMessage]::new($method, $Uri)
  try {
    if ($Json) { $request.Content = [Net.Http.StringContent]::new($Json, [Text.Encoding]::UTF8, 'application/json') }
    foreach ($name in $Headers.Keys) { $request.Headers.Add($name, $Headers[$name]) }
    $response = $HttpClient.SendAsync($request).GetAwaiter().GetResult()
    try {
      $body = $null
      if ($response.Content.Headers.ContentType.MediaType -eq 'application/json') {
        $body = ConvertFrom-Json ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
      }
      return @{
        Status = [int]$response.StatusCode
        Body = $body
        RoutedService = $response.Headers.Contains('X-Routed-Service')
      }
    } finally {
      $response.Dispose()
    }
  } finally {
    $request.Dispose()
  }
}

function Assert-HttpStatus($Response, [int[]]$Expected) {
  if ($Response.Status -notin $Expected) {
    throw "HTTP $($Response.Status), mong đợi $($Expected -join '/')."
  }
}

function Assert-StackHealth([switch]$NlpDown) {
  $response = Invoke-Http "$GatewayUrl/api/v1/gateway/health"
  Assert-HttpStatus $response 200
  $expectedStatus = if ($NlpDown) { 'PARTIAL' } else { 'UP' }
  $checks = @($response.Body.data.services)
  if ($response.Body.data.status -ne $expectedStatus -or $checks.Count -ne $Services.Count) {
    throw "Gateway cần báo $expectedStatus và trả đúng $($Services.Count) service."
  }
  foreach ($service in $Services) {
    $expected = if ($NlpDown -and $service -eq 'nlp-conversation-service') { 'DOWN' } else { 'UP' }
    $check = @($checks | Where-Object service -eq $service)
    if ($check.Count -ne 1 -or $check[0].status -ne $expected) { throw "$service cần ở trạng thái $expected." }
  }
}

function Wait-NlpTarget([string]$Health) {
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    $response = Invoke-Http "$PrometheusUrl/prometheus/api/v1/targets"
    Assert-HttpStatus $response 200
    $target = $response.Body.data.activeTargets | Where-Object { $_.labels.job -eq 'nlp-conversation-service' }
    if ($target.health -eq $Health) { return }
    Start-Sleep -Seconds 1
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "Prometheus chưa báo NLP $Health sau 30 giây."
}

function Invoke-FaultTest {
  Assert-StackHealth
  try {
    Invoke-Compose stop nlp | Out-Host
    $response = Invoke-Http "$GatewayUrl/api/v1/nlp/parse" '{"text":"phở bò"}'
    Assert-HttpStatus $response @(502, 503)
    if ($response.Body.success -ne $false -or $response.Body.error -notmatch 'nlp-conversation-service.*không khả dụng') {
      throw 'Gateway chưa trả lỗi tiếng Việt cho dịch vụ NLP.'
    }
    Assert-StackHealth -NlpDown
    foreach ($path in @('/api/v1/geo/map-config', '/admin.html')) {
      Assert-HttpStatus (Invoke-Http "$GatewayUrl$path") 200
    }
    $auth = Invoke-Http "$GatewayUrl/api/v1/auth/session"
    Assert-HttpStatus $auth 401
    if (-not $auth.RoutedService) { throw 'Auth Service chưa phản hồi qua Gateway.' }
    Wait-NlpTarget 'down'
  } finally {
    Invoke-Compose restart --no-deps nlp | Out-Host
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
      try {
        Assert-StackHealth
        break
      } catch {
        if ([DateTime]::UtcNow -ge $deadline) { throw }
        Start-Sleep -Seconds 1
      }
    } while ($true)
    Wait-NlpTarget 'up'
  }
}

function Invoke-Test([string]$Name, [scriptblock]$Check) {
  try {
    & $Check
    Write-Host "[PASS] $Name" -ForegroundColor Green
    return $true
  } catch {
    Write-Host "[FAIL] $Name - $($_.Exception.Message)" -ForegroundColor Red
    return $false
  }
}

$savedEnvironment = @{}
$HttpClient = $null
$exitCode = 0
$ngrokConflictMessage = 'ERR_NGROK_334 - URL đã có endpoint hoạt động. Hãy kiểm tra Agents trong ngrok Dashboard và dừng endpoint cũ hoặc chọn URL khác.'
try {
  if (-not (Test-Path -LiteralPath $EnvFile)) {
    Copy-Item -LiteralPath "$EnvFile.example" -Destination $EnvFile
    Write-Host 'Đã tạo backend/.env từ backend/.env.example.'
  }
  Write-Host ''
  Write-Host 'Nhập dữ liệu cần thiết' -ForegroundColor Cyan
  Set-ApiKeys

  do {
    $mode = Read-Host 'Chọn chế độ 1 = localhost (mặc định), 2 = ngrok'
    $mode = $mode.Trim()
  } until ($mode -in @('', '1', '2'))
  $useNgrok = $mode -eq '2'

  $token = ''
  if ($useNgrok) {
    do { $token = Read-Secret 'Nhập NGROK_AUTHTOKEN' } until ($token)
  }
  $runTests = (Read-Host 'Chạy test API qua cổng localhost sau khi khởi động? [y/N]').Trim() -match '^(y|yes|c|có)$'
  $runFaultTest = $false
  if ($runTests) {
    $runFaultTest = (Read-Host 'Chạy thêm bài 6? NLP sẽ tạm dừng rồi tự bật lại [y/N]').Trim() -match '^(y|yes|c|có)$'
  }

  Write-Host ''
  Write-Host 'Đang khởi động Docker' -ForegroundColor Cyan
  foreach ($name in ($ApiKeys + @('AUTH_COOKIE_SECURE', 'NGROK_AUTHTOKEN', 'COMPOSE_PROFILES'))) {
    $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $null, 'Process')
  }
  $env:AUTH_COOKIE_SECURE = if ($useNgrok) { '1' } else { '0' }
  if ($useNgrok) {
    $env:NGROK_AUTHTOKEN = $token
    $ComposeArgs += @('--profile', 'ngrok')
  } else {
    $env:COMPOSE_PROFILES = 'localhost'
    # Unselecting a profile leaves its existing containers alone.
    Invoke-Compose --profile ngrok rm -s -f ngrok
  }

  $buildOption = if ($NoBuild) { '--no-build' } else { '--build' }
  $upArgs = @('up', '-d', '--wait', $buildOption)
  try {
    Invoke-Compose @upArgs
  } catch {
    if ($useNgrok -and (Get-NgrokErrorCode) -eq 'ERR_NGROK_334') { throw $ngrokConflictMessage }
    throw
  } finally {
    if ($useNgrok) {
      [Environment]::SetEnvironmentVariable('NGROK_AUTHTOKEN', $null, 'Process')
      $token = $null
    }
  }

  $GatewayUrl = Get-PublishedUrl gateway 4000
  $PrometheusUrl = Get-PublishedUrl prometheus 9090
  Write-Host "Ứng dụng $GatewayUrl/  |  Admin $GatewayUrl/admin.html"
  Write-Host "Grafana $GatewayUrl/grafana/  |  Prometheus $PrometheusUrl/prometheus/"

  if ($useNgrok -or $runTests) {
    Add-Type -AssemblyName System.Net.Http
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $handler.UseCookies = $false
    $handler.AllowAutoRedirect = $false
    $HttpClient = [Net.Http.HttpClient]::new($handler)
    $HttpClient.Timeout = [TimeSpan]::FromSeconds(15)
  }

  if ($useNgrok) {
    $inspectorUrl = $null
    $ngrokError = $null
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    $tunnels = @()
    do {
      try {
        if (-not $inspectorUrl) { $inspectorUrl = Get-PublishedUrl ngrok 4040 }
        $response = Invoke-Http "$inspectorUrl/api/tunnels"
        $tunnels = @($response.Body.tunnels | Where-Object public_url -Like 'https://*')
      } catch {
        $tunnels = @()
      }
      if ($tunnels.Count) { break }
      $ngrokError = Get-NgrokErrorCode
      if ($ngrokError -eq 'ERR_NGROK_334') { break }
      Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($tunnels.Count) {
      foreach ($tunnel in $tunnels) {
        $publicUrl = $tunnel.public_url.TrimEnd('/')
        Write-Host "ngrok $publicUrl/  |  Admin $publicUrl/admin.html"
        Write-Host "Grafana $publicUrl/grafana/  |  Prometheus $publicUrl/prometheus/"
      }
    } else {
      if ($ngrokError -eq 'ERR_NGROK_334') {
        Write-Warning $ngrokConflictMessage
      } else {
        $errorDetail = if ($ngrokError) { " ($ngrokError)" } else { '' }
        Write-Warning "Chưa thấy URL HTTPS của ngrok$errorDetail."
        if ($inspectorUrl) { Write-Host "Ngrok Inspector $inspectorUrl/" }
      }
      $exitCode = 1
    }
  }

  Write-Host ''
  Write-Host 'Tài khoản đăng nhập mẫu' -ForegroundColor Cyan
  Write-Host 'User (trang ứng dụng)  |  Email minh.quan@angiday.vn  |  Mật khẩu User12345'
  Write-Host 'Admin (/admin.html)    |  Email admin.moderator@angiday.vn  |  Mật khẩu Admin12345'
  try {
    $grafanaLogin = @(Invoke-Compose exec -T grafana printenv GF_SECURITY_ADMIN_USER GF_SECURITY_ADMIN_PASSWORD)
    if ($grafanaLogin.Count -ne 2) { throw 'Không đọc đủ cấu hình đăng nhập Grafana.' }
    Write-Host "Grafana (/grafana/)   |  Tên đăng nhập $($grafanaLogin[0])  |  Mật khẩu cấu hình $($grafanaLogin[1])"
  } catch {
    Write-Warning 'Chưa đọc được cấu hình đăng nhập Grafana.'
  }
  Write-Host ''

  if ($runTests) {
    Write-Host 'Đang chạy các test' -ForegroundColor Cyan
    $results = @(
      (Invoke-Test '1. Gateway và 7 service có kết nối đến DB riêng' { Assert-StackHealth })
      (Invoke-Test '2. Thiếu dish trả 400 INVALID_REQUEST' {
        $response = Invoke-Http "$GatewayUrl/api/v1/restaurants/search" '{}'
        Assert-HttpStatus $response 400
        if ($response.Body.success -ne $false -or $response.Body.code -ne 'INVALID_REQUEST' -or
            $response.Body.error -cne 'Cần chuỗi dish.') { throw 'Nội dung báo lỗi không đúng.' }
      })
      (Invoke-Test '3. Cú pháp NLP sai trả 422' {
        $response = Invoke-Http "$GatewayUrl/api/v1/nlp/parse" '{"text":"phở bò 50k 2km"}'
        Assert-HttpStatus $response 422
        if ($response.Body.success -ne $false -or
            $response.Body.error -cne 'Chỉ nhập tên món. Chọn giá và bán kính bằng bộ lọc.') { throw 'Nội dung báo lỗi không đúng.' }
      })
      (Invoke-Test '4. Gateway chặn yêu cầu chưa đăng nhập' {
        $response = Invoke-Http "$GatewayUrl/api/v1/user/preferences"
        Assert-HttpStatus $response 401
        if ($response.RoutedService) { throw 'Gateway đã chuyển tiếp yêu cầu tới service.' }
      })
      (Invoke-Test '5. Gateway chặn header ADMIN do client tự gửi' {
        $response = Invoke-Http "$GatewayUrl/api/v1/price-reports" -Headers @{ 'x-user-role' = 'ADMIN' }
        Assert-HttpStatus $response @(401, 403)
        if ($response.RoutedService) { throw 'Gateway đã chuyển tiếp yêu cầu tới service.' }
      })
    )
    if ($runFaultTest) {
      $results += Invoke-Test '6. Cô lập lỗi NLP, kiểm tra Prometheus và phục hồi' { Invoke-FaultTest }
    } else {
      Write-Host '[SKIP] 6. Cô lập lỗi NLP'
    }
    if ($false -in $results) { $exitCode = 1 }
  }
} catch {
  Write-Host "[ERROR] $($_.Exception.Message)" -ForegroundColor Red
  $exitCode = 1
} finally {
  if ($HttpClient) { $HttpClient.Dispose() }
  foreach ($name in $savedEnvironment.Keys) {
    [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process')
  }
}
exit $exitCode
