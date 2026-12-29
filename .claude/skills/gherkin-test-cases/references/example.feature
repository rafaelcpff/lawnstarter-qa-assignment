@signup
Feature: Customer signs up for a service
  Background:
    Given a prospective customer with a service address

  # Risk: R1, R2
  @gate
  Scenario: Customer completes sign-up and sees the new service
    When the customer selects "<option>"
    Then the service is listed in their account
